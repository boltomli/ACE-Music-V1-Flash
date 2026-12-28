// acemusic-dit: music tokens and tokenized text conditions to audio latents (.npy, [frames, 128])
//
//   acemusic-dit --model dit.gguf --prompt-ids prompt.npy --lyric-ids lyric.npy --music-tokens music_tokens.npy
//                 --out latent.npy [--seed N | --noise noise.npy] [--reference ref.npy --redo N]
//                 [--sampler midpoint] [--steps N] [--full-context] [--dump DIR] [--device MTL0]
//
// The inputs are what the PyTorch and MLX DiT workers receive after tokenization, so the
// output can be compared value by value with theirs. --dump also writes the two encoder
// outputs and the first velocity.

#include "dit-generate.h"
#include "npy.h"
#include "profile.h"

#include <chrono>
#include <cstring>
#include <map>

int main(int argc, char ** argv) {
    std::map<std::string, std::string> option;
    bool                               full_context = false, profile = false;
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--full-context")) {
            full_context = true;
        } else if (!strcmp(argv[i], "--profile")) {
            profile = true;  // after the run, time one backbone evaluation operator by operator
        } else if (i + 1 < argc) {
            option[argv[i] + 2] = argv[i + 1];
            i++;
        }
    }
    if (!option.count("model") || !option.count("music-tokens") || !option.count("out")) {
        fprintf(stderr,
                "usage: %s --model dit.gguf --prompt-ids p.npy --lyric-ids l.npy --music-tokens music_tokens.npy --out "
                "latent.npy\n",
                argv[0]);
        return 1;
    }
    if (option.count("device") && !backend_set_device(option["device"].c_str())) {
        return 1;
    }
    using clock = std::chrono::steady_clock;
    auto since  = [](clock::time_point start) {
        return std::chrono::duration<double>(clock::now() - start).count();
    };

    auto started = clock::now();
    Dit  dit;
    dit_load(&dit, option["model"].c_str());
    fprintf(stderr, "[DiT] loaded in %.2f s\n", since(started));

    DitRequest request;
    request.music_tokens = npy_read_ints(option["music-tokens"].c_str());
    request.sampler      = option.count("sampler") ? option["sampler"] : "midpoint";
    request.steps        = option.count("steps")        ? atoi(option["steps"].c_str()) :
                           request.sampler == "ab3"     ? 15 :
                           request.sampler == "euler50" ? 50 :
                                                          16;
    request.seed         = option.count("seed") ? strtoull(option["seed"].c_str(), NULL, 10) : 0;
    request.redo         = option.count("redo") ? atoi(option["redo"].c_str()) : 0;
    request.full_context = full_context;
    if (option.count("noise")) {
        request.noise = npy_read(option["noise"].c_str()).data;
    }
    if (option.count("reference")) {
        request.reference = npy_read(option["reference"].c_str()).data;
    }

    started                     = clock::now();
    std::vector<int32_t> prompt = npy_read_ints(option["prompt-ids"].c_str());
    std::vector<int32_t> lyric  = npy_read_ints(option["lyric-ids"].c_str());
    request.prompt = dit_encode_text(&dit, dit.prompt, dit.prompt_embed, prompt.data(), (int) prompt.size());
    request.lyric  = dit_encode_text(&dit, dit.lyric, dit.lyric_embed, lyric.data(), (int) lyric.size());
    const double condition_seconds = since(started);

    const int64_t frames = (int64_t) request.music_tokens.size();
    if (option.count("dump")) {
        const std::string dir = option["dump"];
        npy_write((dir + "/prompt.npy").c_str(), request.prompt.data(), { (int64_t) prompt.size(), dit.prompt.hidden });
        npy_write((dir + "/lyric.npy").c_str(), request.lyric.data(), { (int64_t) lyric.size(), dit.lyric.hidden });
        // The velocity of the first solver evaluation: the noise itself at t = 1.
        DitRequest one           = request;
        one.sampler              = "euler";
        one.steps                = 1;
        std::vector<float> first = dit_generate(&dit, one);
        // One Euler step from t = 1 returns noise - velocity.
        std::vector<float> noise =
            one.noise.empty() ? dit_seeded_noise(full_context ? (int) frames : 768, one.seed) : one.noise;
        for (size_t i = 0; i < first.size(); i++) {
            first[i] = noise[i] - first[i];
        }
        npy_write((dir + "/velocity.npy").c_str(), first.data(), { frames, 128 });
        dit.seconds_backbone = 0;
        dit.evaluations      = 0;
    }

    started                    = clock::now();
    std::vector<float> latent  = dit_generate(&dit, request);
    const double       seconds = since(started);
    npy_write(option["out"].c_str(), latent.data(), { frames, 128 });
    fprintf(stderr, "[DiT] %lld frames, %d evaluations: conditions %.3f s, solver %.3f s (%.3f s per evaluation)\n",
            (long long) frames, dit.evaluations, condition_seconds, seconds, dit.seconds_backbone / dit.evaluations);
    if (profile) {
        profile_graph(dit.sched, dit.graph, 40);
    }
    dit_free(&dit);
    return 0;
}
