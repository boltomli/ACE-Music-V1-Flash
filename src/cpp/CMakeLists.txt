cmake_minimum_required(VERSION 3.14...3.28)

# A pip-installed ROCm SDK (the rocm[devel] wheels) keeps the HIP toolchain inside a Python
# environment: ROCM_PATH is not in the environment, hipcc cannot find its device libraries
# without HIP_DEVICE_LIB_PATH, and CMake has no HIP language on Windows, so llama.cpp compiles
# its sources with hipcc as the C++ compiler. All three are settled before project() tests it.
if (WIN32 AND GGML_HIP)
    if (NOT DEFINED ENV{ROCM_PATH})
        set(ACEMUSIC_PYTHON        python)
        set(ACEMUSIC_PYTHON_BESIDE "$ENV{CONDA_PREFIX}/python.exe")
        if (EXISTS "${ACEMUSIC_PYTHON_BESIDE}")
            set(ACEMUSIC_PYTHON "${ACEMUSIC_PYTHON_BESIDE}")
        endif()
        execute_process(COMMAND "${ACEMUSIC_PYTHON}" -m rocm_sdk path --root
                        OUTPUT_VARIABLE ACEMUSIC_ROCM_SDK OUTPUT_STRIP_TRAILING_WHITESPACE
                        ERROR_QUIET RESULT_VARIABLE ACEMUSIC_ROCM_SDK_RESULT)
        if (ACEMUSIC_ROCM_SDK_RESULT EQUAL 0 AND EXISTS "${ACEMUSIC_ROCM_SDK}/lib/llvm/amdgcn/bitcode")
            set(ENV{ROCM_PATH} "${ACEMUSIC_ROCM_SDK}")
            set(ENV{HIP_DEVICE_LIB_PATH} "${ACEMUSIC_ROCM_SDK}/lib/llvm/amdgcn/bitcode")
            if (NOT DEFINED CMAKE_C_COMPILER)
                set(CMAKE_C_COMPILER   "${ACEMUSIC_ROCM_SDK}/lib/llvm/bin/clang.exe" CACHE FILEPATH "")
            endif()
            if (NOT DEFINED CMAKE_CXX_COMPILER)
                set(CMAKE_CXX_COMPILER "${ACEMUSIC_ROCM_SDK}/bin/hipcc.exe" CACHE FILEPATH "")
            endif()
        else()
            unset(ACEMUSIC_ROCM_SDK)
        endif()
    endif()
    # Clang links Windows programs with the SDK, whose resource compiler is not on PATH
    # outside a Visual Studio prompt.
    if (NOT DEFINED CMAKE_RC_COMPILER AND NOT DEFINED ENV{RC})
        find_program(ACEMUSIC_RC_COMPILER rc.exe)
        if (NOT ACEMUSIC_RC_COMPILER)
            # The SDK lives beside the program files, whose " (x86)" cannot be spelled in a
            # CMake environment reference.
            file(GLOB ACEMUSIC_RC_COMPILERS
                 "C:/Program Files (x86)/Windows Kits/10/bin/*/x64/rc.exe"
                 "C:/Program Files/Windows Kits/10/bin/*/x64/rc.exe")
            if (ACEMUSIC_RC_COMPILERS)
                list(LENGTH ACEMUSIC_RC_COMPILERS ACEMUSIC_RC_COUNT)
                math(EXPR ACEMUSIC_RC_LAST "${ACEMUSIC_RC_COUNT} - 1")
                list(GET ACEMUSIC_RC_COMPILERS ${ACEMUSIC_RC_LAST} ACEMUSIC_RC_COMPILER)
            endif()
        endif()
        if (ACEMUSIC_RC_COMPILER)
            set(CMAKE_RC_COMPILER "${ACEMUSIC_RC_COMPILER}" CACHE FILEPATH "")
        endif()
    endif()
endif()

project(acemusic-cpp LANGUAGES C CXX)

if (ACEMUSIC_ROCM_SDK)
    list(APPEND CMAKE_PREFIX_PATH "${ACEMUSIC_ROCM_SDK}/lib/cmake")
    message(STATUS "HIP SDK from the pip ROCm packages: ${ACEMUSIC_ROCM_SDK}")
elseif (WIN32 AND GGML_HIP)
    message(STATUS "HIP SDK not found through the rocm packages: set ROCM_PATH and HIP_DEVICE_LIB_PATH")
endif()
if (WIN32 AND GGML_HIP AND NOT CMAKE_CXX_COMPILER MATCHES "hipcc")
    message(FATAL_ERROR "On Windows a HIP build compiles llama.cpp with hipcc as the C++ compiler; "
                        "pass -DCMAKE_CXX_COMPILER=<ROCm>/bin/hipcc.exe and a C compiler of the same "
                        "family, -DCMAKE_C_COMPILER=<ROCm>/lib/llvm/bin/clang.exe.")
endif()

# CMake has no HIP language on Windows, where llama.cpp compiles through hipcc as C++, so the
# architecture is named the way hipcc expects it: the one the machine reports, or AMDGPU_TARGETS.
if (WIN32 AND GGML_HIP)
    if (ACEMUSIC_ROCM_SDK AND NOT AMDGPU_TARGETS AND NOT GPU_TARGETS AND NOT CMAKE_HIP_ARCHITECTURES)
        execute_process(COMMAND "${ACEMUSIC_ROCM_SDK}/lib/llvm/bin/amdgpu-arch.exe"
                        OUTPUT_VARIABLE AMDGPU_TARGETS OUTPUT_STRIP_TRAILING_WHITESPACE
                        ERROR_QUIET RESULT_VARIABLE ACEMUSIC_ARCH_RESULT)
        if (NOT ACEMUSIC_ARCH_RESULT EQUAL 0)
            unset(AMDGPU_TARGETS)
        endif()
    endif()
    if (NOT AMDGPU_TARGETS)
        set(AMDGPU_TARGETS ${GPU_TARGETS})
    endif()
    if (AMDGPU_TARGETS)
        string(REPLACE "\n" ";" AMDGPU_TARGETS "${AMDGPU_TARGETS}")
        foreach (ACEMUSIC_GPU IN LISTS AMDGPU_TARGETS)
            add_compile_options("$<$<COMPILE_LANGUAGE:CXX>:--offload-arch=${ACEMUSIC_GPU}>")
        endforeach()
        message(STATUS "HIP architectures: ${AMDGPU_TARGETS}")
    endif()
endif()

# The C++ backend: acemusic-lm (the language model on llama.cpp) and acemusic-audio (the DiT
# and the audio decoder on ggml, the tensor library inside llama.cpp).
#
# llama.cpp is one fixed revision with llama.patch applied (the loop of the Qwen3.5 graph, the
# shared core layers and the output range). By default that revision is downloaded and patched
# at configure time; -DLLAMA_DIR=path uses a source tree that already has the patch instead.
# The device is chosen with the usual options: -DGGML_CUDA=ON, -DGGML_HIP=ON, -DGGML_VULKAN=ON;
# Metal is enabled by default on macOS.
option(ACEMUSIC_CUDA_BLACKWELL "Configure CUDA build for NVIDIA Blackwell (sm_120)" OFF)
if(ACEMUSIC_CUDA_BLACKWELL)
    set(GGML_CUDA ON CACHE BOOL "Enable ggml CUDA backend" FORCE)
    if(NOT CMAKE_CUDA_ARCHITECTURES)
        set(CMAKE_CUDA_ARCHITECTURES "120" CACHE STRING "NVIDIA Blackwell sm_120" FORCE)
    endif()
    set(GGML_CUDA_FA_ALL_QUANTS ON CACHE BOOL "Enable FlashAttention across quant formats" FORCE)
    message(STATUS "Blackwell CUDA preset enabled: CMAKE_CUDA_ARCHITECTURES=${CMAKE_CUDA_ARCHITECTURES}")
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()
find_package(Threads REQUIRED)
if(MSVC)
    add_compile_definitions(_CRT_SECURE_NO_WARNINGS)
    add_compile_options("$<$<COMPILE_LANGUAGE:C,CXX>:/utf-8>")
endif()

set(LLAMA_DIR "" CACHE PATH "llama.cpp source tree with llama.patch applied (default: download the pinned revision)")
set(LLAMA_REVISION ed2153e708de813c35559102aed43b3085179c27)
# The programs and the ggml device libraries go to the build root, where
# ggml_backend_load_all() looks for the libraries.
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR})
set(CMAKE_LIBRARY_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR})
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(LLAMA_CURL OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "llama.cpp tools; ON for llama-quantize")
# llama.cpp's common library holds its speculative decoding (the DSpark draft model).
set(LLAMA_BUILD_COMMON ON CACHE BOOL "" FORCE)
if(LLAMA_DIR)
    add_subdirectory(${LLAMA_DIR} llama.cpp)
    set(llama_SOURCE_DIR ${LLAMA_DIR})
else()
    # The archive of one revision; a clone would bring the whole history.
    include(FetchContent)
    FetchContent_Declare(llama
        URL https://github.com/ggml-org/llama.cpp/archive/${LLAMA_REVISION}.tar.gz
        URL_HASH SHA256=6f8b8d144bbbfca47c5c0e9b3b636d6b320f84b2978ba507dc275d155479ae06
        # The ceiling keeps git from applying the patch relative to a repository above the build directory.
        PATCH_COMMAND ${CMAKE_COMMAND} -E env GIT_CEILING_DIRECTORIES=<SOURCE_DIR>/..
                      git apply ${CMAKE_CURRENT_SOURCE_DIR}/llama.patch)
    FetchContent_MakeAvailable(llama)
endif()

add_executable(acemusic-lm tools/acemusic-lm.cpp)
target_link_libraries(acemusic-lm PRIVATE llama-common llama)

# acemusic-audio is the resident program; the other two run one model on saved arrays.
foreach(tool acemusic-audio acemusic-dit acemusic-decode)
    add_executable(${tool} tools/${tool}.cpp)
    target_include_directories(${tool} PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)
    target_include_directories(${tool} SYSTEM PRIVATE ${llama_SOURCE_DIR}/ggml/include ${llama_SOURCE_DIR}/ggml/src)
    target_link_libraries(${tool} PRIVATE ggml Threads::Threads)
endforeach()

# Release packages link llama and ggml statically. Install just the worker programs
# and their notices so the archive can be unpacked outside the build tree.
install(TARGETS acemusic-lm acemusic-audio RUNTIME DESTINATION . COMPONENT cpp-runtime)
if(TARGET llama-quantize)
    install(TARGETS llama-quantize RUNTIME DESTINATION . COMPONENT cpp-runtime)
endif()
install(FILES src/acestep.cpp.LICENSE ${llama_SOURCE_DIR}/licenses/LICENSE-jsonhpp
        DESTINATION licenses COMPONENT cpp-runtime)
install(FILES ${llama_SOURCE_DIR}/LICENSE DESTINATION licenses
        RENAME llama.cpp.LICENSE COMPONENT cpp-runtime)
install(FILES ${llama_SOURCE_DIR}/vendor/cpp-httplib/LICENSE DESTINATION licenses
        RENAME cpp-httplib.LICENSE COMPONENT cpp-runtime)

foreach(tool acemusic-lm acemusic-audio acemusic-dit acemusic-decode)
    set_target_properties(${tool} PROPERTIES RUNTIME_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR})
    if(WIN32)
        # Windows headers otherwise turn min and max into macros.
        target_compile_definitions(${tool} PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
        # llama.cpp puts the ggml and llama DLLs in bin/, while a Windows program looks for
        # them beside itself before anywhere else.
        if(BUILD_SHARED_LIBS AND NOT CMAKE_VERSION VERSION_LESS 3.21)
            add_custom_command(TARGET ${tool} POST_BUILD
                               COMMAND ${CMAKE_COMMAND} -E copy_if_different
                                       $<TARGET_RUNTIME_DLLS:${tool}> ${CMAKE_RUNTIME_OUTPUT_DIRECTORY}
                               COMMAND_EXPAND_LISTS)
        endif()
    endif()
    if(NOT MSVC)
        target_compile_options(${tool} PRIVATE -Wall -Wextra -Wno-unused-parameter -Wno-unused-function)
    endif()
endforeach()
