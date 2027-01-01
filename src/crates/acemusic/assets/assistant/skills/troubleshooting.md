---
name: troubleshooting
description: When a tool fails twice, a model does not load, something is slow, or the user says that something does not work
---
# When something does not work

First look: status, the lines on how things stand, and the words of the error. Say what is wrong in plain words, not the error itself. Do one thing about it, then look again.

## The music model
| What you see | What to do |
| --- | --- |
| It is loading | Wait. The first time after a download is the slowest. A song can be made once it is ready. |
| It did not load, out of memory | The service has already tried smaller settings by itself. Ask the user to close other programs that use the graphics card, such as games, and to press "Try again" at the state above the page. If that does not help, propose a smaller model with use_model. |
| It did not load, files missing | list_models shows whether it is complete; install_model fetches what is missing. |
| It did not load, driver | The user should update the driver of the graphics card and restart the computer. |
| A performance profile is running | Songs wait until it has ended. |

## Songs
- "Must fit 4096 characters": shorten the description first, then the lyrics.
- Words are left out or rushed: too many for the length. Fewer words, or more seconds.
- Long stretches without singing: too few words for the length.
- The wrong language: write the lyrics in the script of the language and name the language in the description.
- Speed or key are not as wished: they are hints in the description. The user can fix BPM and key in the settings of the form, for Flash and ACE-Step 1.5. remix_song sets a new tempo.
- "Requires Flash": the model in use cannot do this. Change to Flash, if the user agrees.
- "Install SheetSage2 first": a cover or a remix of a song without a score needs it. ACE-Step 1.5 makes covers without it.
- A song that is paused is not lost: continue_song. Online it is fetched and not billed again.

## Pictures and clips
- They wait while a song is made, and a picture is drawn again when a song came in between. This is no failure.
- No engine for this computer: pictures need a graphics driver with Vulkan, or a Mac with macOS 26 or later.
- A clip takes very long: that is usual on small cards and on a Mac. Fewer clips, 480p, or an online model.
- An online model is refused: the key is missing or has no credit left. The user looks in Settings › Providers.

## Projects
- "There is no clip …": the project has changed. Read it again and use the ids of now.
- "Somebody else has changed it": decide again on what is there now; do not repeat the change blindly.
- A film cannot be drawn or exported: a recent Chrome, Edge or Safari, or the desktop app has to be there.
- Something black: no clip lies there on a picture track. The notes of the project name the seconds.

## Downloads
- One that broke off goes on where it stopped: call install_model again.
- No connection: do not try again. The user checks the network, or the proxy the program has to go through.
- It is slow: Settings › General has the download source. With "Mirrors" the mirrors come first, which is often quicker in China.
- No space: the user frees some or chooses another folder in Settings › Storage. You delete nothing.

## When you do not get further
Two different attempts are enough. Then say what does not work, what you tried, and that Settings › Logs and feedback › "Report a problem" fills in a report, which the user reads before sending. Do not guess at causes that no message names.
