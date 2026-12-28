// acemusic-audio: the DiT and the audio decoder as one resident process
//
//   acemusic-audio --dit dit.gguf --decoder audio-decoder.gguf [--device NAME]
//
// The Python worker (acemusic/backend/cpp/worker.py) answers the coordinator's
// requests with this process. Commands arrive as lines on stdin, arrays travel as .npy
// files whose paths contain no spaces, and every command is answered by one line:
//
//   condition <prompt_ids.npy> <lyric_ids.npy>
//       encode both texts ahead of the first window          ->  ok <seconds> <prompt_hit> <lyric_hit>
//   dit <music_tokens.npy> <prompt_ids.npy> <lyric_ids.npy> <reference.npy> <out.npy>
//       <seed> <redo> <steps> <sampler> <full_context 0|1>
//       denoise the music tokens and save the latent           ->  ok <frames> <model_frames> <condition_seconds>
//                                                                    <seconds> <cache_hit 0|1>
//   decode <latent.npy> <out.npy> <start_sample> <first_piece 0|1>
//       decode the latent and save interleaved stereo PCM     ->  ok <samples> <seconds>

#include "audio-decoder.h"
#include "dit-generate.h"
#include "npy.h"

#include <chrono>
#include <deque>
#include <iostream>
#include <sstream>
#ifdef _WIN32
#    include <fcntl.h>
#    include <io.h>
#endif

// The last eight encoded texts of one encoder, by their token ids.
struct TextCache {
    std::deque<std::pair<std::vector<int32_t>, std::vector<float>>> entries;
};

static const std::vector<float> & encode(Dit *                        dit,
                                         const DitTower &             tower,
                                         const ggml_fp16_t *          table,
                                         TextCache &                  cache,
                                         const std::vector<int32_t> & ids,
                                         bool *                       hit) {
    for (auto it = cache.entries.begin(); it != cache.entries.end(); ++it) {
        if (it->first == ids) {
            auto entry = *it;
            cache.entries.erase(it);
            cache.entries.push_back(std::move(entry));
            *hit = true;
            return cache.entries.back().second;
        }
    }
    *hit = false;
    cache.entries.emplace_back(ids, dit_encode_text(dit, tower, table, ids.data(), (int) ids.size()));
    if (cache.entries.size() > 8) {
        cache.entries.pop_front();
    }
    return cache.entries.back().second;
}

int main(int argc, char ** argv) {
#ifdef _WIN32
    // No newline translation: the answers are read as bytes by the Python worker.
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    const char *dit_path = NULL, *decoder_path = NULL, *expected_refiner = NULL;
    for (int i = 1; i + 1 < argc; i += 2) {
        if (!strcmp(argv[i], "--dit")) {
            dit_path = argv[i + 1];
        } else if (!strcmp(argv[i], "--expected-refiner")) {
            expected_refiner = argv[i + 1];
        } else if (!strcmp(argv[i], "--decoder")) {
            decoder_path = argv[i + 1];
        } else if (!strcmp(argv[i], "--device") && !backend_set_device(argv[i + 1])) {
            return 1;
        }
    }
    using clock = std::chrono::steady_clock;
    auto since  = [](clock::time_point start) {
        return std::chrono::duration<double>(clock::now() - start).count();
    };

    Dit          dit;
    AudioDecoder decoder = {};
    dit_load(&dit, dit_path, expected_refiner);
    audio_decoder_load(&decoder, decoder_path);
    TextCache prompts, lyrics;
    printf("ready %s midpoint", ggml_backend_name(dit.backends.backend));
    if (expected_refiner) {
        printf(" %s", expected_refiner);
    }
    printf("\n");
    fflush(stdout);

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string        command;
        in >> command;
        auto started = clock::now();
        if (command == "condition" || command == "dit") {
            std::string tokens, prompt_path, lyric_path, reference, out;
            if (command == "dit") {
                in >> tokens;
            }
            in >> prompt_path >> lyric_path;
            bool         prompt_hit, lyric_hit;
            const auto & prompt =
                encode(&dit, dit.prompt, dit.prompt_embed, prompts, npy_read_ints(prompt_path.c_str()), &prompt_hit);
            const auto & lyric =
                encode(&dit, dit.lyric, dit.lyric_embed, lyrics, npy_read_ints(lyric_path.c_str()), &lyric_hit);
            const double condition_seconds = since(started);
            if (command == "condition") {
                printf("ok %.6f %d %d\n", condition_seconds, (int) prompt_hit, (int) lyric_hit);
            } else {
                DitRequest request;
                int        full_context;
                in >> reference >> out >> request.seed >> request.redo >> request.steps >> request.sampler >>
                    full_context;
                request.music_tokens      = npy_read_ints(tokens.c_str());
                request.prompt            = prompt;
                request.lyric             = lyric;
                request.reference         = npy_read(reference.c_str()).data;
                request.full_context      = full_context != 0;
                std::vector<float> latent = dit_generate(&dit, request);
                const int64_t      frames = (int64_t) request.music_tokens.size();
                npy_write(out.c_str(), latent.data(), { frames, 128 });
                printf("ok %lld %lld %.6f %.6f %d\n", (long long) frames,
                       (long long) (frames + (full_context ? frames % 2 : 0)), condition_seconds, since(started),
                       (int) (prompt_hit && lyric_hit));
            }
        } else if (command == "decode") {
            std::string latent_path, out;
            int64_t     start_sample;
            int         first_piece;
            in >> latent_path >> out >> start_sample >> first_piece;
            NpyArray           latent = npy_read(latent_path.c_str());
            std::vector<float> pcm    = audio_decoder_decode(&decoder, latent.data.data(), (int) latent.shape[0],
                                                             start_sample, first_piece != 0);
            npy_write(out.c_str(), pcm.data(), { (int64_t) pcm.size() / 2, 2 });
            printf("ok %lld %.6f\n", (long long) pcm.size() / 2, since(started));
        }
        fflush(stdout);
    }
    // Release model buffers before the shared Metal device is destroyed at process exit.
    audio_decoder_free(&decoder);
    dit_free(&dit);
    return 0;
}
