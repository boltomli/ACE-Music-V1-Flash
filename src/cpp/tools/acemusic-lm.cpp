// acemusic-lm: the Flash language model as a resident process on llama.cpp
//
//   acemusic-lm --model lm.gguf [--drafter drafter.gguf] [--vocab-only] [--context N] [--gpu-layers N]
//                 [--threads N]
//
// The ggml CPU threadpool stays attached to the context even when every layer is offloaded, so
// with a GPU present --threads defaults to one: its threads then only carry the few host-side
// operations, and each extra one costs about 0.7 cores of CPU time with no measured speed gain
// (F16 lm.gguf + drafter.gguf, RX 9060 XT: 73 ms/token and 0.8 cores at one thread against 3.5
// cores at sixteen). --threads 0 keeps llama.cpp's own count (the physical cores), the default for
// a CPU-only run (`--gpu-layers 0` or no GPU).
//
// The stage protocol (prompts, plan / score / music-token stages, retries) stays in Python
// (acemusic/lm.py); this process tokenizes and samples one stage at a time. Commands
// arrive as lines on stdin, answers leave as lines on stdout:
//
//   tokenize <bytes>\n<text>            ->  ids <n> <id>...
//   detokenize <n> <id>...              ->  text <bytes>\n<text>
//   sample <seed> <limit> <temperature> <top_k> <top_p> <penalty> <window> <history>
//          <allow_first> <allow_last> <block_first> <block_last> <cancel> <halt> <draft> <n_stop> <id>...
//   ids <n> <id>...                     ->  tok <id> <text of the token, in hex> (one line per token)
//                                           end stop <id> | end length | end paused | end halted
//
// `sample` continues the prompt given on the following `ids` line. Sampling per token:
//   1. vocabulary: ids in [block_first, block_last] are excluded; when allow_first >= 0 only
//      [allow_first, allow_last] and the stop ids remain;
//   2. window penalty: every id among the last `window` tokens of the current stage (the
//      prompt's last `history` tokens belong to it) that occurred c times has its logit
//      multiplied by penalty^c when negative and divided by it otherwise;
//   3. temperature, top-k, top-p, then one draw.
// With --drafter the DSpark draft model (llama.cpp's draft-dspark speculation) proposes up to
// <draft> tokens per round, drawn under the same rule; the target scores them in one pass and
// accepts or redraws them so that the output follows its own distribution exactly (see
// sample_speculative). <draft> 0 samples the stage without proposals.
//
// The process keeps the model's memory between commands: a prompt that extends what is
// already decoded only decodes the new tokens; any other prompt is decoded from its start,
// because the recurrent layers' state cannot be rolled back. Sampling stops at a stop id, at
// `limit` tokens, or when the file `cancel` (pause) or `halt` (the caller saw its text end
// marker) appears.

#include "arg.h"
#include "common.h"
#include "gguf.h"
#include "llama.h"
#include "lm-report.h"
#include "log.h"
#include "speculative.h"

#include <sys/stat.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iomanip>
#include <iostream>
#include <random>
#include <sstream>
#include <string>
#include <thread>
#ifdef _WIN32
#    include <fcntl.h>
#    include <io.h>
#else
#    include <unistd.h>
#endif
#include <vector>

// The protocol stream. Standard output itself is pointed at standard error in main, so that
// nothing llama.cpp prints can end up between the protocol's lines.
static FILE * g_out = nullptr;
#define say(...) fprintf(g_out, __VA_ARGS__)

static bool exists(const std::string & path) {
    struct stat info;
    return path != "-" && stat(path.c_str(), &info) == 0;
}

// 64-bit file offsets; fseeko is POSIX-only.
static int seek_file(FILE * file, size_t offset) {
#ifdef _WIN32
    return _fseeki64(file, (long long) offset, SEEK_SET);
#else
    return fseeko(file, (off_t) offset, SEEK_SET);
#endif
}

// Seconds since `start`, for the per-stage report.
static double seconds_since(std::chrono::steady_clock::time_point start) {
    return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
}

static std::vector<llama_token> read_ids(std::istream & in) {
    size_t count;
    in >> count;
    std::vector<llama_token> ids(count);
    for (auto & id : ids) {
        in >> id;
    }
    return ids;
}

struct Engine {
    llama_model *            model;
    llama_context *          context = nullptr;
    const llama_vocab *      vocab;
    int                      n_vocab, n_batch = 512;
    std::vector<llama_token> decoded;  // tokens the context's memory holds, in order

    // DSpark speculation (null without --drafter)
    common_speculative * speculative   = nullptr;
    llama_context *      draft_context = nullptr;
    bool                 exact         = true;  // `decoded` is exactly what the memories hold
    // A stage sampled without proposals leaves the draft model's memory behind: the next stage
    // with proposals rebuilds it from its start.
    bool                 draft_stale   = false;
};

// Bring the context's memory to exactly `ids` and return the logits after its last token.
static const float * decode_prompt(Engine & e, const std::vector<llama_token> & ids) {
    size_t shared = 0;
    // `exact` is false when a stage ended with tokens in the memory it never emitted.
    if (e.exact) {
        while (shared < e.decoded.size() && shared < ids.size() && e.decoded[shared] == ids[shared]) {
            shared++;
        }
    }
    // The last token is always decoded again so that its logits are available.
    if (!e.exact || shared < e.decoded.size() || shared == ids.size()) {
        llama_memory_clear(llama_get_memory(e.context), true);
        e.decoded.clear();
        shared = 0;
    }
    for (size_t start = shared; start < ids.size(); start += e.n_batch) {
        const size_t count = std::min(ids.size() - start, (size_t) e.n_batch);
        llama_batch  batch = llama_batch_init((int) count, 0, 1);
        for (size_t i = 0; i < count; i++) {
            batch.token[i]     = ids[start + i];
            batch.pos[i]       = (llama_pos) (start + i);
            batch.n_seq_id[i]  = 1;
            batch.seq_id[i][0] = 0;
            batch.logits[i]    = start + i + 1 == ids.size();
        }
        batch.n_tokens = (int) count;
        if (llama_decode(e.context, batch) != 0) {
            fprintf(stderr, "[LM] FATAL: decode failed at token %zu\n", start);
            exit(1);
        }
        llama_batch_free(batch);
    }
    e.decoded = ids;
    e.exact   = true;
    return llama_get_logits_ith(e.context, -1);
}

struct Recipe {
    uint64_t                 seed;
    int                      limit, top_k, window, history;
    double                   temperature, top_p, penalty;
    llama_token              allow_first, allow_last, block_first, block_last;
    std::string              cancel, halt;
    int                      draft;  // proposals per round with a draft model
    std::vector<llama_token> stops;
};

// A token and its probability.
struct Choice {
    llama_token token;
    double      p;
};

typedef std::vector<Choice> Distribution;

// The stage's distribution for one position, after its rule: the kept tokens, most likely
// first, with probabilities that sum to one. `stage` holds the stage's tokens so far.
static void distribution(const Engine &                   e,
                         const Recipe &                   r,
                         const float *                    logits,
                         const std::vector<llama_token> & stage,
                         Distribution &                   out) {
    // tokens of the window with their adjusted logits
    std::vector<std::pair<llama_token, float>> penalized;
    if (r.window > 0 && r.penalty != 1.0) {
        const size_t from = stage.size() > (size_t) r.window ? stage.size() - r.window : 0;
        for (size_t i = from; i < stage.size(); i++) {
            const llama_token id = stage[i];
            if (std::find_if(penalized.begin(), penalized.end(), [&](auto & entry) { return entry.first == id; }) ==
                penalized.end()) {
                const double factor = std::pow(r.penalty, (double) std::count(stage.begin() + from, stage.end(), id));
                penalized.emplace_back(id, (float) (logits[id] < 0 ? logits[id] * factor : logits[id] / factor));
            }
        }
    }
    // The top_k largest logits of the stage's vocabulary, kept in a min-heap. A penalty only
    // lowers a logit, so it is looked up for the few tokens that would enter the heap.
    // A count of 0 (or less) keeps the whole vocabulary.
    const int                                  top_k = r.top_k > 0 ? r.top_k : e.n_vocab;
    std::vector<std::pair<float, llama_token>> heap;
    heap.reserve((size_t) top_k + 1);
    auto offer = [&](llama_token id) {
        float value = logits[id];
        if ((int) heap.size() == top_k && value <= heap.front().first) {
            return;
        }
        for (auto & entry : penalized) {
            if (entry.first == id) {
                value = entry.second;
            }
        }
        if ((int) heap.size() < top_k) {
            heap.emplace_back(value, id);
            std::push_heap(heap.begin(), heap.end(), std::greater<>());
        } else if (value > heap.front().first) {
            std::pop_heap(heap.begin(), heap.end(), std::greater<>());
            heap.back() = { value, id };
            std::push_heap(heap.begin(), heap.end(), std::greater<>());
        }
    };
    if (r.allow_first >= 0) {
        for (llama_token id = r.allow_first; id <= r.allow_last; id++) {
            offer(id);
        }
        for (llama_token id : r.stops) {
            offer(id);
        }
    } else {
        const llama_token blocked = r.block_first >= 0 ? r.block_first : e.n_vocab;
        for (llama_token id = 0; id < blocked; id++) {
            offer(id);
        }
        for (llama_token id = r.block_first >= 0 ? r.block_last + 1 : e.n_vocab; id < e.n_vocab; id++) {
            offer(id);
        }
    }
    std::sort(heap.begin(), heap.end(), std::greater<>());
    out.clear();
    double total = 0;
    for (auto & entry : heap) {
        out.push_back({ entry.second, std::exp(((double) entry.first - heap[0].first) / r.temperature) });
        total += out.back().p;
    }
    // top-p: the smallest set of most likely tokens whose probability reaches top_p
    double kept = 0;
    size_t size = 0;
    while (size < out.size() && kept < r.top_p * total) {
        kept += out[size++].p;
    }
    out.resize(size);
    for (auto & choice : out) {
        choice.p /= kept;
    }
}

static double probability(const Distribution & d, llama_token token) {
    for (auto & choice : d) {
        if (choice.token == token) {
            return choice.p;
        }
    }
    return 0.0;
}

// The token at `point` of the distribution's cumulative probability, 0 <= point < 1.
static llama_token pick(const Distribution & d, double point) {
    for (auto & choice : d) {
        point -= choice.p;
        if (point < 0) {
            return choice.token;
        }
    }
    return d.back().token;
}

// The stage's tokens as one range of the output head: llama.cpp then reads only those rows of
// the 280 thousand-row head (and of the draft model's heads) instead of all of it on every
// pass. The music stage is its tokens and the end tokens just below them; a text stage is
// everything below the blocked range.
static void set_output_range(Engine & e, const Recipe & r) {
    int32_t first = 0, count = 0;
    if (r.allow_first >= 0) {
        llama_token low = r.allow_first, high = r.allow_last;
        for (llama_token id : r.stops) {
            low  = std::min(low, id);
            high = std::max(high, id);
        }
        first = low;
        count = high - low + 1;
    } else if (r.block_first >= 0 && r.block_last == e.n_vocab - 1) {
        count = r.block_first;
    }
    llama_set_output_range(e.context, first, count);
    if (e.draft_context) {
        llama_set_output_range(e.draft_context, first, count);
    }
}

static void emit_token(const Engine & e, llama_token token) {
    // The token's text travels as hex, so that the caller can follow the stage's text
    // without asking this process while it samples.
    char      piece[512];
    const int bytes = llama_token_to_piece(e.vocab, token, piece, sizeof(piece), 0, true);
    say("tok %d ", token);
    for (int i = 0; i < bytes; i++) {
        say("%02x", (unsigned char) piece[i]);
    }
    say("\n");
    fflush(g_out);
}

static void sample(Engine & e, const Recipe & r, std::vector<llama_token> ids) {
    std::vector<llama_token>               stage(ids.end() - r.history, ids.end());
    std::mt19937_64                        random(r.seed);
    std::uniform_real_distribution<double> uniform(0.0, 1.0);
    Distribution                           choices;
    double                                 decode_seconds = 0, sampling_seconds = 0;
    int                                    produced = 0;
    set_output_range(e, r);
    auto          started         = std::chrono::steady_clock::now();
    const float * logits          = decode_prompt(e, ids);
    const double  prefill_seconds = seconds_since(started);
    for (produced = 0;; produced++) {
        if (produced == r.limit) {
            say("end length\n");
            break;
        }
        if (exists(r.cancel)) {
            say("end paused\n");
            break;
        }
        if (exists(r.halt)) {
            say("end halted\n");
            break;
        }
        started = std::chrono::steady_clock::now();
        distribution(e, r, logits, stage, choices);
        const llama_token token = pick(choices, uniform(random));
        sampling_seconds += seconds_since(started);
        if (std::find(r.stops.begin(), r.stops.end(), token) != r.stops.end()) {
            say("end stop %d\n", token);
            break;
        }
        emit_token(e, token);
        stage.push_back(token);
        ids.push_back(token);
        started = std::chrono::steady_clock::now();
        logits  = decode_prompt(e, ids);
        decode_seconds += seconds_since(started);
    }
    fprintf(stderr, "[LM] stage: %d tokens, prefill %.2f s, decode %.2f s, sampling %.2f s\n", produced,
            prefill_seconds, decode_seconds, sampling_seconds);
    fflush(g_out);
}

// With a draft model the target's memory holds the prompt without its last token, which is
// scored together with the proposals. Every target batch also goes to the speculation, which
// feeds the draft model the target's hidden states.
static void prepare_speculative(Engine & e, const std::vector<llama_token> & ids) {
    const std::vector<llama_token> prompt(ids.begin(), ids.end() - 1);
    const bool                     extends = !e.draft_stale && e.exact && e.decoded.size() <= prompt.size() &&
                         std::equal(e.decoded.begin(), e.decoded.end(), prompt.begin());
    if (!extends) {
        llama_memory_clear(llama_get_memory(e.context), true);
        llama_memory_clear(llama_get_memory(e.draft_context), true);
        e.decoded.clear();
    }
    e.draft_stale = false;
    common_batch batch(e.context);
    for (size_t start = e.decoded.size(); start < prompt.size(); start += e.n_batch) {
        batch.clear();
        for (size_t i = start; i < std::min(prompt.size(), start + e.n_batch); i++) {
            batch.add(prompt[i], (llama_pos) i, 0, false);
        }
        llama_process(e.context, LLAMA_PROCESS_TYPE_DECODE, batch.get());
        common_speculative_process(e.speculative, batch);
    }
    e.decoded = prompt;
    e.exact   = true;
    common_speculative_begin(e.speculative, 0, e.decoded);
}

// The draft model's Markov head, read from its GGUF. It adds  w2[token] . w1[previous token]
// to the logit of every token, and llama.cpp's graph chains it on the most likely previous
// token. When a proposal was sampled instead, the logits of the next position are corrected
// here for the token actually proposed; only the rows of the stage's token range are needed.
struct MarkovHead {
    FILE *             file      = nullptr;
    size_t             w1_offset = 0, w2_offset = 0;
    int                rank  = 0;
    llama_token        first = -1, last = -1;  // the range `rows` holds
    std::vector<float> rows;                   // w2 of that range, [tokens, rank]
};

static void markov_open(MarkovHead & m, const std::string & path, int n_vocab) {
    struct gguf_init_params params = { true, nullptr };
    struct gguf_context *   gguf   = gguf_init_from_file(path.c_str(), params);
    const size_t            data   = gguf_get_data_offset(gguf);
    const int64_t           w1     = gguf_find_tensor(gguf, "markov_w1.weight");
    const int64_t           w2     = gguf_find_tensor(gguf, "markov_w2.weight");
    m.w1_offset                    = data + gguf_get_tensor_offset(gguf, w1);
    m.w2_offset                    = data + gguf_get_tensor_offset(gguf, w2);
    const size_t w1_size           = gguf_get_tensor_size(gguf, w1);
    const size_t w2_size           = gguf_get_tensor_size(gguf, w2);
    // w1 holds one column of `rank` float16 values per token
    m.rank                         = (int) (w1_size / sizeof(ggml_fp16_t) / n_vocab);
    fprintf(stderr, "[LM] draft markov head: rank=%d w1=%.1f MiB w2=%.1f MiB\n", m.rank,
            (double) w1_size / (1024.0 * 1024.0), (double) w2_size / (1024.0 * 1024.0));
    gguf_free(gguf);
    m.file = fopen(path.c_str(), "rb");
}

// Rows [first, first + count) of one of the two matrices, float16 on disk, as float.
static void markov_read(MarkovHead & m, size_t offset, llama_token first, size_t count, float * out) {
    std::vector<ggml_fp16_t> half(count * m.rank);
    seek_file(m.file, offset + (size_t) first * m.rank * sizeof(ggml_fp16_t));
    const size_t got = fread(half.data(), sizeof(ggml_fp16_t), half.size(), m.file);
    (void) got;
    ggml_fp16_to_fp32_row(half.data(), out, (int64_t) half.size());
}

// logits[first..last] += w2[token] . (w1[proposed] - w1[assumed])
static void markov_correct(MarkovHead & m,
                           float *      logits,
                           llama_token  first,
                           llama_token  last,
                           llama_token  proposed,
                           llama_token  assumed) {
    if (m.first != first || m.last != last) {
        m.rows.resize((size_t) (last - first + 1) * m.rank);
        markov_read(m, m.w2_offset, first, (size_t) (last - first + 1), m.rows.data());
        m.first = first;
        m.last  = last;
    }
    std::vector<float> change(m.rank), other(m.rank);
    markov_read(m, m.w1_offset, proposed, 1, change.data());
    markov_read(m, m.w1_offset, assumed, 1, other.data());
    for (int i = 0; i < m.rank; i++) {
        change[i] -= other[i];
    }
    for (llama_token id = first; id <= last; id++) {
        const float * row    = m.rows.data() + (size_t) (id - first) * m.rank;
        float         sum[8] = { 0 };
        for (int i = 0; i < m.rank; i += 8) {
            for (int k = 0; k < 8; k++) {
                sum[k] += row[i + k] * change[i + k];
            }
        }
        logits[id] += ((sum[0] + sum[1]) + (sum[2] + sum[3])) + ((sum[4] + sum[5]) + (sum[6] + sum[7]));
    }
}

static MarkovHead g_markov;

// The sampling loop with a draft model; see the top of the file. A round, as in the MLX backend
// (backend/mlx/sampled_round.py): the draft model proposes tokens drawn from its own
// distributions q under the stage's rule; the target scores them in one pass; each proposal
// is accepted with probability min(1, p / q) against the target's distribution p under the
// same rule; the first one rejected is drawn again from norm(max(0, p - q)); when all are
// accepted the target's last position gives one more token. The output follows p exactly.
static void sample_speculative(Engine & e, const Recipe & r, const std::vector<llama_token> & ids) {
    std::vector<llama_token>               stage(ids.end() - r.history, ids.end());
    std::mt19937_64                        random(r.seed);
    std::uniform_real_distribution<double> uniform(0.0, 1.0);

    set_output_range(e, r);
    const auto prefill_started = std::chrono::steady_clock::now();
    prepare_speculative(e, ids);
    const double              prefill_seconds = seconds_since(prefill_started);
    llama_tokens              prompt          = e.decoded;  // everything the target's memory holds
    llama_token               id_last         = ids.back();
    int                       n_past          = (int) prompt.size();
    int                       produced        = 0;
    llama_tokens              greedy;  // llama.cpp's own proposals: the most likely token per position
    common_batch              batch(e.context);
    std::vector<float>        corrected(e.n_vocab);
    std::vector<Distribution> q;
    Distribution              p;
    // what the round structure achieved, for the log: rounds, proposals and how many held
    int                       rounds = 0, proposals = 0, accepted = 0;
    // wall time of each part of a round; the rest of the stage is Python-side work
    double                    draft_seconds = 0, decode_seconds = 0, sampling_seconds = 0, speculate_seconds = 0;
    double                    memory_seconds = 0;
    auto                      report         = [&] {
        fprintf(stderr,
                                             "[LM] draft model: %d tokens in %d rounds, %d of %d proposals held; prefill %.2f s, "
                                                                          "draft %.2f s, decode %.2f s, speculate %.2f s, rollback %.2f s, sampling %.2f s\n",
                                             produced, rounds, accepted, proposals, prefill_seconds, draft_seconds, decode_seconds,
                                             speculate_seconds, memory_seconds, sampling_seconds);
    };

    while (true) {
        // a round starts here: the memories hold exactly `prompt`
        const char * end = produced == r.limit ? "end length\n" :
                           exists(r.cancel)    ? "end paused\n" :
                           exists(r.halt)      ? "end halted\n" :
                                                 nullptr;
        if (end) {
            e.decoded = prompt;
            say("%s", end);
            fflush(g_out);
            report();
            return;
        }
        greedy.clear();
        if (r.draft > 0) {
            common_speculative_get_draft_params(e.speculative, 0) = {
                /* .drafting = */ true,
                /* .n_max    = */ std::max(1, std::min(r.draft, r.limit - produced - 1)),
                /* .pos0     = */ n_past,
                /* .id_last  = */ id_last,
                /* .prompt   = */ &prompt,
                /* .result   = */ &greedy,
            };
            const auto started = std::chrono::steady_clock::now();
            common_speculative_draft(e.speculative);
            draft_seconds += seconds_since(started);
            llama_memory_seq_rm(llama_get_memory(e.draft_context), 0, n_past, -1);
        }

        // the proposals: one draw per position from the draft model's distribution
        std::vector<llama_token> proposed, seen = stage;
        q.resize(greedy.size());
        const auto sampling_started = std::chrono::steady_clock::now();
        for (size_t j = 0; j < greedy.size(); j++) {
            const float * logits = llama_get_logits_ith(e.draft_context, (int32_t) j);
            if (j > 0 && proposed[j - 1] != greedy[j - 1] && r.allow_first >= 0) {
                std::copy(logits, logits + e.n_vocab, corrected.begin());
                markov_correct(g_markov, corrected.data(), r.allow_first, r.allow_last, proposed[j - 1], greedy[j - 1]);
                logits = corrected.data();
            }
            distribution(e, r, logits, seen, q[j]);
            proposed.push_back(pick(q[j], uniform(random)));
            seen.push_back(proposed.back());
        }
        sampling_seconds += seconds_since(sampling_started);

        // the target scores [last token, proposals...] in one pass
        batch.clear();
        batch.add(id_last, n_past++, 0, true);
        for (size_t j = 0; j < proposed.size(); j++) {
            batch.add(proposed[j], (llama_pos) (n_past + j), 0, true);
        }
        const auto decode_started = std::chrono::steady_clock::now();
        llama_process(e.context, LLAMA_PROCESS_TYPE_DECODE, batch.get());
        decode_seconds += seconds_since(decode_started);
        const auto speculate_started = std::chrono::steady_clock::now();
        common_speculative_process(e.speculative, batch);
        speculate_seconds += seconds_since(speculate_started);

        std::vector<llama_token> drawn;
        seen                      = stage;
        const auto target_started = std::chrono::steady_clock::now();
        for (size_t j = 0; j <= proposed.size(); j++) {
            distribution(e, r, llama_get_logits_ith(e.context, (int32_t) j), seen, p);
            if (j == proposed.size()) {
                drawn.push_back(pick(p, uniform(random)));
                break;
            }
            const double target = probability(p, proposed[j]), draft = probability(q[j], proposed[j]);
            if (uniform(random) * draft < target) {
                drawn.push_back(proposed[j]);
                seen.push_back(proposed[j]);
                continue;
            }
            // rejected: draw from what the target gives beyond the draft
            Distribution rest;
            double       total = 0;
            for (auto & choice : p) {
                const double extra = choice.p - probability(q[j], choice.token);
                if (extra > 0) {
                    rest.push_back({ choice.token, extra });
                    total += extra;
                }
            }
            for (auto & choice : rest) {
                choice.p /= total;
            }
            drawn.push_back(pick(rest, uniform(random)));
            break;
        }
        sampling_seconds += seconds_since(target_started);
        const int held = (int) drawn.size() - 1;
        rounds++;
        proposals += (int) proposed.size();
        accepted += held;
        const auto memory_started = std::chrono::steady_clock::now();
        common_speculative_accept(e.speculative, 0, (uint16_t) held);
        n_past += held;
        // drop the proposals that did not hold (the recurrent layers go back by their snapshots)
        llama_memory_seq_rm(llama_get_memory(e.context), 0, n_past, -1);
        llama_memory_seq_rm(llama_get_memory(e.draft_context), 0, n_past, -1);
        memory_seconds += seconds_since(memory_started);

        // The memories now hold every drawn token but the last. Ending before the last one
        // leaves more in them than was emitted, so the next command starts from a clean memory.
        for (size_t i = 0; i < drawn.size(); i++) {
            const bool stop = std::find(r.stops.begin(), r.stops.end(), drawn[i]) != r.stops.end();
            if (stop || produced == r.limit) {
                if (stop) {
                    say("end stop %d\n", drawn[i]);
                } else {
                    say("end length\n");
                }
                e.exact = false;
                fflush(g_out);
                report();
                return;
            }
            prompt.push_back(id_last);
            id_last = drawn[i];
            stage.push_back(drawn[i]);
            emit_token(e, drawn[i]);
            produced++;
        }
    }
}

// ---------------------------------------------------------------------------------------------------
// The log filter
//
// llama.cpp's vocabulary loader logs one line per control token that is not an end-of-generation
// token, at debug level:
//
//   load: control token: 280777 '<|32700|>' is not marked as EOG
//
// The vocabulary holds hundreds of those tokens, and the tokenizer program never calls
// common_init(), so llama.cpp's default callback prints every level and these notices arrive one
// line each among the loader's parameter dump, burying it. They are counted and summarized
// instead (report_dropped); without the common logger the other debug lines are dropped as well,
// which is the INFO threshold of the common logger.
static bool               g_common_log      = false;  // llama.cpp's own log formatting is in use
static unsigned long long g_dropped_notices = 0;

static void filtered_log(enum ggml_log_level level, const char * text, void * user_data) {
    // Whether the line would reach the log at all: the common logger gates on the verbosity
    // threshold, while the default one prints every level. Only counted lines are reported, so
    // the summary never claims a line was dropped that would have stayed hidden anyway.
    const bool would_print = g_common_log ? common_log_get_verbosity(level) <= common_log_get_verbosity_thold() : true;
    if (strstr(text, "is not marked as EOG") != nullptr) {
        if (would_print) {
            g_dropped_notices++;
        }
        return;
    }
    if (g_common_log) {
        common_log_default_callback(level, text, user_data);
        return;
    }
    // Without the common logger nothing gates the levels, so keep the debug chatter out.
    if (level == GGML_LOG_LEVEL_DEBUG || level == GGML_LOG_LEVEL_CONT) {
        return;
    }
    fputs(text, stderr);
    fflush(stderr);
}

static void report_dropped() {
    if (g_dropped_notices > 0) {
        fprintf(stderr, "[LM] filtered %llu vocabulary notices (control tokens that are not EOG)\n", g_dropped_notices);
        g_dropped_notices = 0;
    }
}

int main(int argc, char ** argv) {
    // Keep the protocol on its own descriptor and send everything else written to standard
    // output to standard error.
#ifdef _WIN32
    // No newline translation: the protocol carries byte counts and raw text.
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    g_out = _fdopen(_dup(1), "wb");
    _dup2(2, 1);
#else
    g_out = fdopen(dup(1), "w");
    dup2(2, 1);
#endif

    std::string model_path, drafter_path, lora_path;
    bool        vocab_only = false;
    float       expected_epsilon = -1.0f;
    int         context = 24576, gpu_layers = 999, threads = -1;
    for (int i = 1; i < argc; i++) {
        std::string word = argv[i];
        if (word == "--vocab-only") {
            vocab_only = true;
        } else if (word == "--model") {
            model_path = argv[++i];
        } else if (word == "--lora" && i + 1 < argc) {
            lora_path = argv[++i];
        } else if (word == "--drafter") {
            drafter_path = argv[++i];
        } else if (word == "--expect-ortho-eps") {
            expected_epsilon = std::stof(argv[++i]);
        } else if (word == "--context") {
            context = atoi(argv[++i]);
        } else if (word == "--gpu-layers") {
            gpu_layers = atoi(argv[++i]);
        } else if (word == "--threads") {
            threads = atoi(argv[++i]);
        }
    }
    // A drafter must match the target depth and injection declared in its metadata.
    bool ortho = false;
    if (expected_epsilon >= 0 || !drafter_path.empty()) {
        gguf_context * metadata = gguf_init_from_file(model_path.c_str(), { true, nullptr });
        if (!metadata) {
            fprintf(stderr, "Could not read target GGUF metadata from %s\n", model_path.c_str());
            return 1;
        }
        const auto epsilon = gguf_find_key(metadata, "qwen35.loop.ortho_epsilon");
        const float gguf_epsilon = epsilon >= 0 ? gguf_get_val_f32(metadata, epsilon) : 0.0f;
        ortho = gguf_epsilon > 0;
        gguf_free(metadata);
        if (expected_epsilon >= 0 && expected_epsilon != gguf_epsilon) {
            fprintf(stderr, "GGUF loop configuration differs from the selected checkpoint. "
                            "Convert its language-model GGUF again (expected epsilon %g, found %g).\n",
                    expected_epsilon, gguf_epsilon);
            return 1;
        }
    }
    if (!drafter_path.empty()) {
        const char * depth = std::getenv("ACEMUSIC_LOOP_DEPTH");
        gguf_context * draft = gguf_init_from_file(drafter_path.c_str(), { true, nullptr });
        if (!draft) {
            fprintf(stderr, "Could not read draft GGUF metadata from %s\n", drafter_path.c_str());
            return 1;
        }
        const std::string taps_key = std::string("ace.flash.draft_taps.") + (depth ? depth : "2");
        const bool compatible = ortho ? gguf_find_key(draft, taps_key.c_str()) >= 0
                                      : ((!depth || std::strcmp(depth, "2") == 0)
                                         && gguf_find_key(draft, "ace.flash.draft_taps.2") < 0);
        gguf_free(draft);
        if (!compatible) {
            drafter_path.clear();
            fprintf(stderr, "[LM] using target-only sampling for this loop configuration\n");
        }
    }
    llama_backend_init();
    llama_log_set(filtered_log, nullptr);
    // See the note at the top of the file: a GPU-resident context does not need a threadpool.
    if (threads < 0 && gpu_layers != 0 && ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_GPU)) {
        threads = 1;
    }
    Engine                             e;
    // With a draft model, llama.cpp's own helpers create both models and contexts with the
    // settings its speculation needs (state snapshots of the recurrent layers among them).
    common_params                      params;
    common_init_result_ptr             target;
    common_speculative_init_result_ptr drafter;
    if (!drafter_path.empty()) {
        // The same options as llama.cpp's speculative example, through its own parser, which
        // also applies the defaults the speculation depends on.
        std::vector<std::string> options = {
            "acemusic-lm",
            "-m",
            model_path,
            "-md",
            drafter_path,
            "--spec-type",
            "draft-dspark",
            "--spec-draft-n-max",
            "8",                                 // the draft model's block; a round may ask for fewer
            "--no-spec-draft-backend-sampling",  // the proposals are drawn here, from the draft model's logits
            "-c",
            std::to_string(context),
            "-b",
            std::to_string(e.n_batch),
            "-ngl",
            std::to_string(gpu_layers),
            "-ngld",
            std::to_string(gpu_layers),
        };
        std::vector<char *> words;
        for (auto & option : options) {
            words.push_back(&option[0]);
        }
        if (!common_params_parse((int) words.size(), words.data(), params, LLAMA_EXAMPLE_SPECULATIVE)) {
            return 1;
        }
        if (threads > 0) {
            params.cpuparams.n_threads                         = threads;
            params.cpuparams_batch.n_threads                   = threads;
            // the draft context takes its own count when one is set
            params.speculative.draft.cpuparams.n_threads       = threads;
            params.speculative.draft.cpuparams_batch.n_threads = threads;
        }
        // The loader's own parameter dump (tensor placement, buffers, the context it builds) is
        // logged at trace level, which the parser's default threshold hides.
        common_log_set_verbosity_thold(LOG_LEVEL_TRACE);
        fprintf(stderr, "[LM] system: %s\n", common_params_get_system_info(params).c_str());
        report_requested(params);
        report_devices();
        common_init();
        // common_init() installs the common logger; keep the filter in front of it.
        g_common_log = true;
        llama_log_set(filtered_log, nullptr);
        target = common_init_from_params(params);
        if (!target || !target->model() || !target->context()) {
            fprintf(stderr, "[LM] FATAL: cannot load %s\n", model_path.c_str());
            return 1;
        }
        e.model   = target->model();
        e.context = target->context();
        report_model("target", model_path, e.model, true);
        report_context("target", e.context);
        common_params draft_params = common_base_params_to_speculative(params);
        drafter                    = common_speculative_init_from_params(draft_params, e.model, e.context);
        if (!drafter || !drafter->model() || !drafter->context()) {
            fprintf(stderr, "[LM] FATAL: cannot load the draft model %s\n", drafter_path.c_str());
            return 1;
        }
        report_model("draft", drafter_path, drafter->model(), true);
        report_context("draft", drafter->context());
        params.speculative.draft.ctx_tgt = e.context;
        params.speculative.draft.ctx_dft = drafter->context();
        e.draft_context                  = drafter->context();
        e.speculative                    = common_speculative_init(params.speculative, 1);
        // The models are up; the loader's trace-level detail is not wanted for every token.
        common_log_set_verbosity_thold(LOG_LEVEL_WARN);
    } else {
        llama_model_params mparams = llama_model_default_params();
        mparams.vocab_only         = vocab_only;
        mparams.n_gpu_layers       = gpu_layers;
        // A vocabulary-only load builds no context, so no thread count is used.
        report_direct(model_path, drafter_path, context, gpu_layers, vocab_only, e.n_batch, vocab_only ? -1 : threads);
        report_devices();
        report_model_params("target", mparams);
        e.model = llama_model_load_from_file(model_path.c_str(), mparams);
        if (!e.model) {
            fprintf(stderr, "[LM] FATAL: cannot load %s\n", model_path.c_str());
            return 1;
        }
        report_model("target", model_path, e.model, !vocab_only);
        if (!vocab_only) {
            llama_context_params cparams = llama_context_default_params();
            cparams.n_ctx                = context;
            cparams.n_batch              = e.n_batch;
            if (threads > 0) {
                cparams.n_threads       = threads;
                cparams.n_threads_batch = threads;
            }
            report_context_params("target", cparams);
            e.context = llama_init_from_model(e.model, cparams);
            if (!e.context) {
                fprintf(stderr, "[LM] FATAL: cannot create the context\n");
                return 1;
            }
            report_context("target", e.context);
        }
    }
    // Attach only to the target, for both direct and speculative decoding.
    // llama.cpp owns the adapter for the lifetime of the base model.
    if (!lora_path.empty()) {
        auto * adapter = llama_adapter_lora_init(e.model, lora_path.c_str());
        float  scale   = 1.0f;
        if (!adapter || !e.context || llama_set_adapters_lora(e.context, &adapter, 1, &scale) != 0) {
            fprintf(stderr, "[LM] FATAL: cannot apply the LoRA adapter\n");
            return 1;
        }
    }
    report_dropped();
    e.vocab   = llama_model_get_vocab(e.model);
    e.n_vocab = llama_vocab_n_tokens(e.vocab);
    if (e.speculative) {
        markov_open(g_markov, drafter_path, e.n_vocab);
    }
    // "ready <vocabulary size> <weight type>", the type being the last word of llama.cpp's description
    char description[128];
    llama_model_desc(e.model, description, sizeof(description));
    const char * type = strrchr(description, ' ');
    say("ready %d %s%s%s\n", e.n_vocab, type ? type + 1 : description, lora_path.empty() ? "" : " lora-loaded",
        expected_epsilon >= 0 ? " loop-checked" : "");
    fflush(g_out);

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string        command;
        in >> command;
        if (command == "tokenize") {
            size_t bytes;
            in >> bytes;
            std::string text(bytes, '\0');
            std::cin.read(&text[0], (std::streamsize) bytes);
            std::cin.ignore(1);  // the newline after the text
            std::vector<llama_token> ids(bytes + 8);
            const int                count =
                llama_tokenize(e.vocab, text.data(), (int) bytes, ids.data(), (int) ids.size(), false, true);
            say("ids %d", count);
            for (int i = 0; i < count; i++) {
                say(" %d", ids[i]);
            }
            say("\n");
        } else if (command == "detokenize") {
            std::vector<llama_token> ids = read_ids(in);
            std::string              text(ids.size() * 16 + 64, '\0');
            int                      count =
                llama_detokenize(e.vocab, ids.data(), (int) ids.size(), &text[0], (int) text.size(), false, true);
            if (count < 0) {
                text.resize(-count);
                count =
                    llama_detokenize(e.vocab, ids.data(), (int) ids.size(), &text[0], (int) text.size(), false, true);
            }
            say("text %d\n", count);
            fwrite(text.data(), 1, count, g_out);
            say("\n");
        } else if (command == "sample") {
            Recipe r;
            size_t stops;
            in >> r.seed >> r.limit >> r.temperature >> r.top_k >> r.top_p >> r.penalty >> r.window >> r.history >>
                r.allow_first >> r.allow_last >> r.block_first >> r.block_last >> std::quoted(r.cancel) >>
                std::quoted(r.halt) >> r.draft >> stops;
            r.stops.resize(stops);
            for (auto & id : r.stops) {
                in >> id;
            }
            std::getline(std::cin, line);
            std::istringstream prompt(line);
            prompt >> command;  // "ids"
            // A stage with no proposals is sampled without the draft model: updating its memory
            // costs a draft forward pass per target token, which the stage would never use.
            if (e.speculative && r.draft > 0) {
                sample_speculative(e, r, read_ids(prompt));
            } else {
                e.draft_stale = e.speculative != nullptr;
                sample(e, r, read_ids(prompt));
            }
        }
        fflush(g_out);
    }
    if (e.speculative) {
        common_speculative_free(e.speculative);
    } else {
        if (e.context) {
            llama_free(e.context);
        }
        llama_model_free(e.model);
    }
    llama_backend_free();
    return 0;
}
