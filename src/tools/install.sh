#!/bin/sh
# Install ACE Music V1 Flash from a terminal.
#
#   curl -fsSL https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/latest/download/install.sh | sh
#
# On a first install with no arguments, the script downloads the
# `acemusic` program for this computer from the latest release, checks it against the
# published checksum, prepares the Python environment (`acemusic setup`) and downloads the
# model files this computer's GPU needs (`acemusic download`). Later installs only replace the CLI.
#
#   sh install.sh --archive FILE    install the program from a local archive, nothing else
#   sh install.sh --rollback        put back the program the last install replaced
#
# Nothing is written outside the install directory, the environment `acemusic setup`
# manages and the models folder; PATH and shell startup files are left alone.
set -eu

REPOSITORY=ACE-Music/ACE-Music-V1-Flash

usage() {
    echo 'Usage: sh install.sh [--prefix DIR]                  program, environment and models'
    echo '       sh install.sh --archive FILE [--prefix DIR]   program only, from a local archive'
    echo '       sh install.sh --rollback [--prefix DIR]       restore the previous program'
    echo 'A local archive needs its .sha256 file beside it.'
    echo 'ACEMUSIC_INSTALL_DIR sets the install directory (default ~/.local/bin).'
    echo 'ACEMUSIC_RELEASE_BASE_URL sets where the release files are downloaded from.'
}

# The release file for this computer, or an explanation of why there is none.
release_asset() {
    case "$(uname -s)-$(uname -m)" in
        Darwin-arm64) echo acemusic-darwin-arm64.tar.gz ;;
        Linux-x86_64) echo acemusic-linux-x86_64.tar.gz ;;
        *)
            echo "There is no prebuilt program for $(uname -s) $(uname -m)." >&2
            echo "Build it from source: https://github.com/$REPOSITORY#install" >&2
            return 1 ;;
    esac
}

sha256_of() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | awk '{print $1}'
    else
        shasum -a 256 "$1" | awk '{print $1}'
    fi
}

# The whole script is one function called on the last line, so a download that stops
# half way through `curl | sh` runs nothing.
install_flash() {
    prefix=${ACEMUSIC_INSTALL_DIR:-"$HOME/.local/bin"}
    archive=
    rollback=false
    while [ "$#" -gt 0 ]; do
        case "$1" in
            --archive|--prefix)
                [ "$#" -ge 2 ] || { echo "$1 needs a value; see sh install.sh --help" >&2; exit 2; }
                if [ "$1" = --archive ]; then archive=$2; else prefix=$2; fi
                shift 2 ;;
            --rollback) rollback=true; shift ;;
            --help|-h) usage; exit 0 ;;
            *) echo "Unknown argument: $1" >&2; exit 2 ;;
        esac
    done

    mkdir -p "$prefix"
    temporary=$(mktemp "$prefix/.acemusic.XXXXXX")
    staging=
    cleanup() {
        rm -f "$temporary"
        if [ -n "$staging" ]; then rm -rf "$staging"; fi
    }
    trap cleanup EXIT
    trap 'exit 130' HUP INT TERM
    destination=$prefix/acemusic
    previous=$prefix/acemusic.previous

    # Only a first install from a release prepares an environment and fetches models.
    # Replacing a CLI must not rerun the hardware-default setup.
    complete=false
    if [ "$rollback" = true ]; then
        [ -f "$previous" ] || { echo 'No previous installation to restore.' >&2; exit 1; }
        cp -p "$previous" "$temporary"
    else
        if [ -z "$archive" ]; then
            complete=true
            asset=$(release_asset)
            base=${ACEMUSIC_RELEASE_BASE_URL:-"https://github.com/$REPOSITORY/releases/latest/download"}
            staging=$(mktemp -d)
            archive=$staging/$asset
            echo "Downloading $asset"
            for file in "$asset" "$asset.sha256"; do
                curl --fail --location --silent --show-error --retry 3 \
                    --output "$staging/$file" "${base%/}/$file"
            done
        fi
        [ -f "$archive.sha256" ] || { echo "Missing checksum: $archive.sha256" >&2; exit 1; }
        expected=$(awk 'NR == 1 { print $1 }' "$archive.sha256")
        [ "$expected" = "$(sha256_of "$archive")" ] || { echo 'Archive checksum mismatch.' >&2; exit 1; }
        # Read only the named executable; archive paths never become filesystem destinations.
        tar -xOf "$archive" acemusic > "$temporary"
        chmod 755 "$temporary"
    fi
    "$temporary" --version
    replaced=false
    if [ -f "$destination" ]; then
        cp -p "$destination" "$previous"
        replaced=true
        complete=false
    fi
    mv -f "$temporary" "$destination"
    echo "Installed $destination"

    if [ "$complete" = true ]; then
        echo 'Preparing the Python environment'
        "$destination" setup
        echo 'Downloading the models for this computer'
        # A download that stops keeps what it has; the same command continues it.
        "$destination" download || {
            echo "The program and its environment are installed; the models are not complete." >&2
            echo "Continue with: $destination download" >&2
            exit 1
        }
    fi

    program=acemusic
    case ":$PATH:" in
        *":$prefix:"*) ;;
        *)
            program=$destination
            echo "To run it as \`acemusic\`, add this directory to PATH: $prefix" ;;
    esac
    if [ "$complete" = true ]; then
        echo 'Ready. Make a song:'
        echo "  $program run \"Warm jazz piano\" -o piano.flac"
    elif [ "$replaced" = true ]; then
        echo 'Existing settings and models were left unchanged.'
        echo 'If a service is running, let any songs finish before restarting it.'
    elif [ "$rollback" = false ]; then
        echo "Next: $program setup (Python environment), then $program download (models)."
        echo 'For a developer-managed environment, set ACEMUSIC_PYTHON to its interpreter.'
    fi
}

install_flash "$@"
