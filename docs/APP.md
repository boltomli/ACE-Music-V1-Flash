# The desktop app and the page

English · [简体中文](i18n/zh/docs/APP.md) · [日本語](i18n/ja/docs/APP.md) · [한국어](i18n/ko/docs/APP.md)

ACE Music V1 Flash has one screen for making songs. The desktop app shows it in its own window; a browser shows the same page at `http://127.0.0.1:23765`. Both talk to the service on this computer that holds the models, and so does the [`acemusic` command](CLI.md): a song made in one appears in the others.

The silent demos use sample data in the English interface and shorten the wait for generation. Expand a GIF under any of the sections below.

- [Open it](#open-it)
- [The first start of the desktop app](#the-first-start-of-the-desktop-app)
- [The screen](#the-screen)
- [Make a song](#make-a-song)
- [Write lyrics and descriptions](#write-lyrics-and-descriptions)
- [Online language models](#online-language-models)
- [Spin: new songs one after another](#spin-new-songs-one-after-another)
- [Start from an example](#start-from-an-example)
- [Listen and download](#listen-and-download)
- [Lyrics in time with the song](#lyrics-in-time-with-the-song)
- [Pause, stop and regenerate](#pause-stop-and-regenerate)
- [The score](#the-score)
- [Cover a song](#cover-a-song)
- [The Studio](#the-studio)
- [Change or clone a voice](#change-or-clone-a-voice)
- [Artwork](#artwork)
- [The editor](#the-editor)
- [Music videos](#music-videos)
- [The library](#the-library)
- [Settings](#settings)
- [AI assistants](#ai-assistants)
- [The desktop pet](#the-desktop-pet)
- [Stop ACE Music](#stop-ace-music)
- [The desktop window and the tray](#the-desktop-window-and-the-tray)
- [When something is wrong](#when-something-is-wrong)

## Open it

Use the desktop app, or open the same page in a browser on this computer.

| You have | Do this |
| --- | --- |
| The desktop app | Open **ACE Music**. It starts the service and shows the page when the models are ready. |
| The command only | Run `acemusic service start`, then open `http://127.0.0.1:23765` in a browser. `acemusic ps` prints the address if it is another one. |

The page is available in English, German, Chinese, Japanese, Korean, Spanish, French, Brazilian Portuguese, Russian, Arabic (laid out from right to left), Hindi, Turkish and Vietnamese. It follows your preferred browser language. Switch languages under **Settings** › **General**. Your browser remembers the choice. A link can also set it: `?lang=ja` opens the page in Japanese and saves that choice.

## The first start of the desktop app

Setup checks your computer, downloads the models you choose and starts the service.

The first time, the app goes through four steps:

1. **This computer.** The graphics card, its memory and the system memory.
2. **How the models will run.** The configuration chosen for that card. **Choose my own** opens the choices; **Back to the recommendation** drops yours.
3. **Model files.** Choose a folder and [select models](MODELS.md). Setup shows the download size when available. You can stop and resume downloads. **Python environment** says where the program's Python packages go, several gigabytes; **Change** puts them on another drive. To make songs without a model, press **Use online** at the top, which is there while the folder has no music model: Setup goes on to the start, and the page asks for your [ACE Music API key](#songs-made-online).
4. **Start.** The app prepares its Python environment and starts the service, showing the time taken and the log. If a step fails, the message says why and **Retry** runs it again.

On the page, choose **Songs**, **Speech** or **Sounds** above the editor. Each task keeps its draft. Open the model menu for license links. In **Settings**, turn on **Reduce motion and disable smooth scrolling** to scroll immediately and stop the player glow.

The first start downloads Python packages and the models, so it takes a while. Later starts go straight to the page. **Setup…** in the application menu opens the steps again.

## The screen

Everything is on one page: the editor, the library, the current song and the player. On a phone or in a narrow window the parts stand below each other.

<details>
<summary>GIF · Switch between Songs, Speech and Sounds (16 s)</summary>

<p align="center"><img src="images/switch-tasks.gif" alt="Switch between Songs, Speech and Sounds" width="100%"></p>

</details>

<p align="center"><img src="images/app-page.png" width="900" alt="The page: Songs, Speech and Sounds on the left, Library in the middle, Current song on the right, the player along the bottom"></p>

<p align="center">Choose <b>Songs</b>, <b>Speech</b> or <b>Sounds</b> on the left. The active model determines the inputs. The library, details and player are shared.</p>

The top bar shows the state of the models and of the current song:

| Top bar | Meaning |
| --- | --- |
| Green dot, **Ready** | The models are loaded. While they load it says **Warming up** and **Generate** is off. |
| **4-bit**, **8-bit**, **BF16** | The language model's precision, in the menu that opens when you click the state. On a Mac, choose another there and press **Reload model**. |
| **Settings** | Language, models, folders, updates, the log and stopping the service: [Settings](#settings) |

Whether a song is queued, being made or paused is written under its title in the player.

## Make a song

Describe a song, add lyrics if you have them, and Flash writes and sings it.

<details>
<summary>GIF · Write a description and lyrics, press Generate, listen while the song is still being made and see its score (19 s)</summary>

<p align="center"><img src="images/app-page.webp" alt="Write a description and lyrics, press Generate, listen while the song is still being made and see its score" width="100%"></p>

</details>

1. In **Description**, say what the song should sound like: style, instruments, mood, voice, tempo.
2. In **Lyrics**, write the words. Put section tags such as `[Verse]` and `[Chorus]` on their own lines. Leave it empty for an instrumental.
3. Press **Generate**.

To look at the plan first, open **Generation settings** in Flash and choose **Score + audio** under **Output**. Under **Plan**, click **Preview plan**. The plan appears below the lyrics: check the key and length, change **BPM** and click **Generate**.

The song appears in the library and becomes the current song. The model first writes a plan (tempo, key, metre, length, language), shown at the top of **Current song**, and then the music. With **Play while generating** on, the player can start as soon as the first audio is ready, while the rest is still being written.

| Under the lyrics | Meaning |
| --- | --- |
| **Generation settings** | Everything else the model can be told. The line names what you have changed. |
| **−** 1 **+** | How many songs to make from this description, each with another seed |

**Generation settings** opens a window with what the loaded model offers, so it is shorter for some models. Empty fields are decided by the model, and **Reset to defaults** undoes your changes.

<p align="center"><img src="images/app-options.jpg" width="760" alt="The generation settings, with what to generate, the target length and playing while generating"></p>

| Group | Setting | Meaning |
| --- | --- | --- |
| **Output** | **Audio** / **Score + audio** / **Score** | **Score + audio** writes a musical score first and then music that follows it; **Score** writes only the score. YuE2 chooses here whether its score has chords. |
| | **Target length (s)** | Seconds, up to 600 |
| | **Play while generating** | On: hear the song while it is made. Off: the audio is rendered once at the end. |
| **Plan** | **Preview plan** | Writes the plan alone. Edit it below the lyrics, then generate. |
| | **BPM**, **Key**, **Time signature**, **Language** | Fix the tempo, the key (`A minor`), the metre (`4/4`) or the language (`en`) |
| | **Thinking** | ACE-Step 1.5 only. Off: the language model writes only the plan. |
| **Sound** | **DiT solver**, **DiT steps**, **DiT guidance**, **Recompute tail** | How the audio model renders. The defaults are the tested ones. |
| **Advanced** | **Seed (-1 for random)** | −1 draws a random one. The same seed with the same settings gives the same song. |
| | **Concurrency (songs at once)** | How many songs may be generated at once, 1 to 4 |
| | **Maximum length (s)** | The song is ended there at the latest |
| | **Musical score refresh** | How often the score is drawn again while it is written |
| | **Language-model sampling** | Temperature, top-k, top-p and repetition penalty for the plan, the score and the music |

Models for speech and sound effects have their voice, tone and speed in the form, and the rest in the same window.

## Write lyrics and descriptions

A language model turns one sentence into a whole song, expands a description, and writes or changes lyrics. It runs on your computer, without the internet, or online with your own API key.

<p align="center"><img src="images/app-write.jpg" width="900" alt="The song form in Simple, with one sentence, and in Advanced, with tags under the description and suggestions under the lyrics"></p>

The switch above the song form decides how much you write yourself:

| Switch | What you fill in |
| --- | --- |
| **Simple** | One sentence in **Song description**, such as *a folk song for my grandmother, male voice*. **Generate** writes the description and the lyrics, then makes the song. **Instrumental** makes music without words and needs no language model. |
| **Advanced** | Every field, as in [Make a song](#make-a-song). The page starts here, and also shows what **Simple** has written. |

In **Advanced**, a language model helps with each field:

- **Expand** writes the description out in full. The tags under it go with what is already there: click one to add it, or the arrows for others.
- **Write lyrics** asks what the song is about; left empty, it goes by the description. Once there are lyrics it is **Change lyrics**: say what should change, or click a suggestion such as **Shorter chorus**.
- **Undo** brings back what was there before.

### The model that writes

Click **Choose a model** and then **Download and set up models**: the desktop app opens Setup at **Lyric writing**. In a browser, download a model in **Settings** › **AI assistants**.

| Model | Download | For |
| --- | --- | --- |
| Qwen3.5 4B | 2.7 GB | Computers with little memory |
| Qwen3.5 9B | 5.7 GB | Recommended |
| Qwen3.8 27B | 16.6 GB | More detailed lyrics, for computers with more memory |
| Qwen4 35B-A3B | 35.2 GB | The best lyrics in our trials, for computers with a lot of memory |

ACE Music runs them with [llama.cpp](https://github.com/ggml-org/llama.cpp), which it downloads with the first one. The model is loaded when there is something to write and leaves the memory before a song is made; the song waits for the reply that is being written. While the graphics card has no room left, the model writes on the processor. On a computer without a llama.cpp build, `ACEMUSIC_LLAMA_SERVER` names a `llama-server` of your own.

You can also write with another model:

- **ACE-Step 1.5** writes the words of its songs itself while it is the chosen song model. It cannot change lyrics that are there.
- Models of [Ollama](https://ollama.com) and [LM Studio](https://lmstudio.ai) are listed while those programs run. Models of Ollama that run in its cloud are not.
- llama.cpp, vLLM and other programs with the OpenAI protocol are entered as [a provider that is not in the list](#a-provider-that-is-not-in-the-list). An address that you entered under **On this computer** in an earlier version stays there until you empty it.
- [Online language models](#online-language-models) run at a provider such as OpenAI or DeepSeek, with your own API key.

## Online language models

A language model of a provider such as OpenAI, Anthropic, Google or DeepSeek can write lyrics for you and run the [assistant](#the-assistant) of ACE Music, with your own API key. It needs no graphics card and no large download.

1. Open **Settings** › **AI assistants** and go to **Online language models**.
2. Press **Install** beside **pi**. [pi](https://github.com/earendil-works/pi) is a small program under the MIT license that connects to these models. ACE Music downloads its official release, about 62 MB on Windows, and checks the file. If the installation breaks off, simply start it again. You can go on with the next step while it runs.
3. Under **Add a provider**, choose yours, enter its key and press **Save**. If you have no key yet, **Get an API key** leads to the page where you make one. If your key is already in an environment variable, such as `DEEPSEEK_API_KEY`, the page says so and you only press **Save**.
4. Tick the models you want to choose from; when there are only a few, all are ticked already. **Test** asks a model for one short reply and shows whether the key and the model work.
5. Choose one under **Language model**, at the top of the page. Later you can change it here, or beside **Writer** in **Simple**.

The help with [lyrics and descriptions](#write-lyrics-and-descriptions) and the [assistant](#the-assistant) then use this model. An online model is used only when you choose it yourself. The models on this computer work as before; to go back to one, choose it in the same place. If the online model you chose is no longer available, the page names it and asks for another one; it never takes one by itself.

### A provider that is not in the list

Choose **Another address** and enter a name, the protocol, the address and the key. The provider's documentation says which protocol it has: **OpenAI Chat Completions**, as most do, **OpenAI Responses**, **Anthropic Messages** or **Google Gemini**.

Leave the key empty to keep the saved one, also when you correct the address; it is then sent to the new address. When you save, ACE Music asks the provider for its models. **Fetch the list** saves what you typed and asks again. If there is no list, type the ID of a model into the search field and press **Add**; to take it away again, untick it and press **Remove**. A program on your own computer or network, such as llama.cpp or vLLM, can do without a key.

**OpenCode Go** is in the list. It wants to know which requests belong together, so each conversation is sent with an ID of its own (`x-opencode-session`), also when you enter an address at opencode.ai yourself.

### What is sent and what it costs

- **What is sent.** What you write, and the description and lyrics in the form. The assistant also tells the model what you have open and which models are installed; in the editor, that includes the texts of the project, the names of its files and, if the model can see, pictures of it. Pictures you attach go to a model that can see, and so do the names and descriptions of your skills and what the assistant reads of them. When you change to an online model in the middle of a conversation, what was said before goes there too. When the assistant looks something up in your library, the titles, descriptions and lyrics of those songs go there too. Recordings are never sent. Like most programs, pi also names itself with its version and your operating system.
- **What it costs.** Whatever the provider charges goes to your account there, also for **Test**. The assistant often needs several replies for one request.
- **Your key** is kept in `keys.json` beside the settings, readable by your user account only, and is sent only to its own provider. It is never shown again and is not in the log.
- **What the model can do.** It has the tools of ACE Music and no others: it cannot open the files on your computer, except the skills you added, or run commands. Before a song or clip that is charged to your account, and before a download, the assistant asks you.
- **To stop using it.** The switch beside a provider takes its models out of the choice and keeps the key. **Remove pi**, below the list, removes the program.

We tested this against stand-ins, not yet with a paid account.

## Spin: new songs one after another

**Spin**, the card right under **Songs**, keeps writing and playing new songs, and you change what they are made of while you listen. It needs the Flash model or an [online model](#songs-made-online).

<p align="center"><img src="images/spin-page.jpg" width="900" alt="A song playing in Spin: the ingredients in the middle, the songs played so far on the left, everything that can be added on the right"></p>

1. Pick a disc to start from, or **New Spin** to choose the ingredients yourself. To start from a song you already have, press **Spin** on that song.
2. The ingredients are in the middle of the player. Tap one to change it, or slide along it for more or less of it. **Add** brings in genres, instruments, lyrics and music from your library; type anything that is not in the list.
3. A change never touches the song that is playing. The next song is written from the new mix right away, and **Next song** takes you to it. The song after the current one is written ahead, so it usually starts at once. If it is not ready when you press **Next song**, the music plays on, the button shows how long it will take, and the new song takes over by itself.

| Ingredient | What you can change |
| --- | --- |
| Genre, instrument | How strong it is. The strongest genre leads |
| Vibe | A point between dark and bright, calm and energetic |
| Voice | Female, male, duet or instrumental; the language of the lyrics, the pitch and the tone |
| Speed | A dial from 50 to 200 BPM: drag the needle, or pick one of five steps and let the genre decide |
| Key | Major, minor, or one of the 24 keys |
| Rhythm | Steady, four on the floor, swing, syncopated, half-time, waltz or 6/8 |
| Tags | Your own words, such as *tape warmth*. The **Mine** tab keeps up to 300; **Manage tags** renames and deletes them |
| Lyrics | A subject, or a line of your own that opens every chorus |
| Music | A song or playlist from your library. Low: **Inspired by**, only its style. Middle: **Loose cover**, its lyrics with a new tune. High: **Cover**, its melody and lyrics in the new style |

In a wide window the songs you have heard stand on the left and everything you can add on the right, where one click is enough. The bar along the bottom moves within the song and sets the volume; the space bar pauses.

A cover needs a score. A song without one is transcribed by SheetSage2; if that is not installed, the page offers it and the song becomes a loose cover.

The clock opens the songs you have heard, where you can also go back to an earlier mix. The bookmark at the top saves the mix as a disc, in this browser. The moon stops Spin after a while. After 30 seconds without a touch, everything but the picture fades, and any movement brings it back. The frame beside the moon does this at once and leaves **only the picture and the music**, on the whole screen where possible: move the pointer or tap to see the playing controls for a moment, and press Esc or the frame again to bring everything back. The arrow at the top left returns to the page, and Spin plays on; **End this Spin** is under **More**. Playing a song that Spin did not make also ends it.

**More** also saves the best 15 seconds of the song as a tall video, in [themes](#music-videos) that suit it, and listening goes on meanwhile.

The film button beside like and dislike, and **Video** on every song you have heard, open that song as a [music video](#music-videos), with themes that suit it. The arrow takes you back to Spin, where the song goes on from the same place.

The lyrics are put together from written lines in Chinese or English, not by a language model, so lines come back after a while.

Songs are kept in a workspace named **Spin** and usually take 50 to 150 MB each, depending on their length. A song that was written ahead and replaced before you heard it is deleted. With **Keep only liked songs**, a song without a like that is in no playlist is deleted after two more have played. This is off at first. When you return to the page, the library shows this workspace, with a button back to the one you had before. Songs you make with **Generate** still go to that one.

## Songs made online

The **ACE Music API** makes songs with **ACE Music V1** and **V1.1 Preview** on its own servers. You need no model and no graphics card, only an API key. Each song is billed to that key at the [current price](https://acemusic.ai/api-docs/pricing/).

1. Get a key on the [ACE Music developer page](https://acemusic.ai/developer/keys/).
2. Open the model menu beside **ACE Music** and choose **V1** or **V1.1 Preview**. The first time, the page asks for the key. It is kept on this computer only and can be changed in **Settings** › **Providers**.
3. Confirm the restart. Then write a description and lyrics and press **Generate**, as for any song. With **Play while generating** on, it plays while it is being made.

Models on this computer never need a key. To go back to one, choose it in the same menu. Without a key, the page also offers **Use a model on this computer**.

| | V1 | V1.1 Preview |
| --- | --- | --- |
| Description, lyrics | Yes | Yes |
| Length | 30 to 360 seconds, or left to the model | 30 to 360 seconds, or left to the model |
| Follows a [score](#cover-a-song) | No | Yes |

Put the tempo, key and meter in the description: the API has no fields for them. It has no seed either, so the same request gives another song. LoRA, plan editing, retakes and editing part of a song need a model on this computer.

The length is a target: a song with few lyrics can end earlier. An ordinary ABC score with one melody is sent as the vocal line. A score with several voices needs the names `Vocal` and `Ins`, as the scores of covers and of V1 Flash have. A score that cannot be read is refused with the line in question and is not billed.

**What is sent.** The description, the lyrics and, for a cover, the score go to the ACE Music API, whose [terms](https://acemusic.ai/api-terms/) apply. Uploaded recordings and the rest of your library stay on this computer: for a cover, the recording is turned into a score here.

**What is billed.** A song is ordered once. **Pause**, a lost connection or a restart of the service never orders it again: continue the song, and the finished one is fetched. **Stop** cannot take an order back, so a song you stop is still billed. A song that fails on the server is not. A batch of four is billed as four songs.

**In Spin**, every song you hear is one order. Spin asks for the next one only near the end of the current one, or when you press **Next song**. A next song that is already ordered is played even if you change the mix; the change is heard in the song after it. If you close the Spin screen, the current song plays on, and Spin ends with it or with the one already ordered: nothing is ordered out of sight. After an hour Spin stops by itself. Use the moon to choose another time.

## Start from an example

The prompt library has 200 ready descriptions, most with lyrics, and it keeps your own prompts too.

<details>
<summary>GIF · Search the prompt library and use an example (9 s)</summary>

<p align="center"><img src="images/flash-prompts.gif" alt="Search the prompt library and use an example" width="100%"></p>

</details>

<p align="center"><b>The prompt library.</b> 200 examples in 30 languages, filtered by text, language and style. <b>Use</b> fills the description and the lyrics; a click on the text shows the lyrics first.</p>

Three buttons at the top of **Songs**:

| Button | What it does |
| --- | --- |
| Dice | Fills in a random example: a short idea in **Simple**, a description with its lyrics in **Advanced** |
| Book | Opens the prompt library: **Examples** that come with ACE Music, and **Mine**, the ones you saved |
| Bookmark | Saves the description and lyrics you have typed as a prompt of your own |

Saved prompts can be renamed, edited and deleted under **Mine**. The command shares them: `acemusic examples --mine`.

## Listen and download

Play a song while it is being made, save it as an audio file, or use its inputs again for the next one.

<details>
<summary>GIF · Save inputs as JSON and try a new style with the same lyrics (11 s)</summary>

<p align="center"><img src="images/flash-reuse.gif" alt="Save inputs as JSON and try a new style with the same lyrics" width="100%"></p>

</details>

To try another arrangement, choose **Reuse inputs** and change the description. **Export inputs JSON** saves the inputs to a file. To restore them later, use **Import inputs JSON** or drop the file on the page.

The player at the bottom plays the current song: play and pause, previous and next song, back 10 seconds, from the start, and like or dislike. While a song is being generated, the page shows how many seconds are ready to play.

In **Current song**:

| Control | What it does |
| --- | --- |
| The title | Edit it to rename the song |
| **Download** | Saves the song in the format you chose last: FLAC (lossless), MP3 (320 kbps), WAV (24-bit), M4A (AAC), Opus or Ogg Vorbis. The arrow in its corner chooses another. M4A needs FFmpeg, except on a Mac. |
| **Make a cover** | Opens the song's score, to [cover it](#cover-a-song) |
| **Video** | Makes a [music video](#music-videos) |
| **Stems** | Opens the song in [the Studio](#the-studio) |
| **Copy** | Copies the description or the lyrics |
| **Sync lyrics** | Times the lyrics to the singing; see [below](#lyrics-in-time-with-the-song) |
| **More** › **Reuse inputs** | Puts this song's description, lyrics and settings back into **Songs** |
| **More** › **Spin** | Starts [Spin](#spin-new-songs-one-after-another) from this song |
| **More** › **Save this song's description and lyrics as a prompt** | Saves this song's description and lyrics as a prompt |
| **More** › **Change artwork** | Replaces the cover with a picture of yours, or [draws new ones](#artwork) on this computer |
| **Stage timings** | How long the language model, the DiT and the decoder took, and the log |

## Lyrics in time with the song

See which line is being sung, go to any line with a click, and save the lyrics with their times as an LRC file, which many music players show while the song plays.

1. Open a finished song. In **Current song**, click **Sync lyrics** beside its lyrics. A recognition model on this computer listens to the song once. If none is installed, the page says so, and the desktop app leads you to the download.
2. Play the song. The line being sung is lit, and a click on a line goes there. The lyrics of an uploaded song can be edited, so there a click places the cursor instead.
3. **Save LRC** saves the file.

- **Your lyrics stay as you wrote them.** The model supplies only the times. A line it did not hear between two others gets an estimated time, and lines nobody sang are left out of the file.
- **The voice alone is heard better than the whole song.** Once the song has stems from [the Studio](#the-studio), **Sync lyrics** is offered again and listens to the vocal. If you already transcribed the vocal there, the times are there at once.
- **While the window is minimized,** the mini player shows the line being sung, and [the desktop pet](#the-desktop-pet) says it.
- Each line has one time; single words have none.

From a terminal: `acemusic lyrics SONG -o song.lrc` ([command line](CLI.md#timed-lyrics)).

## Pause, stop and regenerate

Pause or end a song that is being made, or keep the beginning of a song and write the rest again.

<details>
<summary>GIF · Keep the first 45 seconds and regenerate the rest (11 s)</summary>

<p align="center"><img src="images/flash-retake.gif" alt="Keep the first 45 seconds and regenerate the rest" width="100%"></p>

</details>

Beside **Generate**, the pause button pauses the song being made and turns into **Resume**; the stop button ends it. A stopped song keeps the audio it has and can be played and downloaded.

**Edit this song** in **Current song** changes a song on its waveform. Every edit makes a new song in the library; the original stays.

| Mode | What to point at | What it does |
| --- | --- | --- |
| **Rewrite** | Drag across a part | Writes that part again and keeps the rest |
| **Continue** | Click a point | Keeps the song up to there and writes everything after it again. Also works on a stopped song |
| **Insert** | Click a point | Adds new music there, as long as **Length of the new part** |
| **Cut** | Drag across a part | Takes it out and joins the ends |
| **Vary** | Nothing | Makes all of the audio again with the same melody and words. Lower **Variation strength** to stay closer to the song |

- Drag an edge of a selection to adjust it, or drag its middle to move it. The play button below the waveform plays the selection, or four seconds before and after a point.
- To change words, edit that line in **Lyrics for the new version** and start the part where the line starts.
- **Exact times and options** has the times in seconds, the length of a rewritten part and **New seed**. **The song goes on with** is the line sung right after the part: the model then reads what follows, so the new part ends where the next words begin. It's set when you change words inside a verse; otherwise choose the line yourself. This matters most on uploaded songs.
- A part can't be rewritten from the first instant of a song, because the model needs music to go on from.
- An uploaded song needs a description and the audio encoder, which the page offers to download with the first edit. The song is analyzed before that edit.

Two buttons under **Edit this song** compare them once the new song is current:

| Button | What it does |
| --- | --- |
| **This take** / **Original** | Shows which version you hear; press it to switch to the other |
| **Loop the cut** | Repeats the seconds around the cut point |

The [CLI guide](CLI.md) lists the limits.

## Remix a song

**Remix**, under **More** in **Current song**, makes a song again in another style. The song goes into **Reference song** with its score, and its words fill the lyrics if that field is empty. Write the new style in the description and press **Generate**.

- **Speed** plays the song from 50% to 150% of its own tempo. Beside the slider are the tempo read from the score and the new one. A tempo in the description, such as "124 BPM", or in the plan's **BPM** field, counts as well while the slider is at 100%: the melody then keeps the nearest pace, so a song at 74 BPM becomes one at 148 without being sung twice as fast.
- **Keep** is the melody and chords, or the melody only, which leaves the chords to the model.
- **Instrumental: an instrument plays the melody** makes a version without singing. In **Simple**, the **Instrumental** switch does the same.
- **Follow my description word for word** is on for a remix. Without it, the model writes its own version of the description, which can drift to another style.

The [CLI guide](CLI.md#remixes) has more on what to expect.

## Voice and style from other songs

**Singer** and **Style** in Create take the voice and the style of a new song from other songs. Click one to choose a library song or an audio file, or drop it there; the menu on the song's card changes what it is used for. **Same singer** and **Same style**, under **More** in **Current song**, fill them with the current song.

- **Singer** needs lyrics for the new song. The first time a song is chosen, its vocal is separated and its words are read, which takes a minute or more without a GPU build of audio.cpp. If no recognizer is installed, the page asks for the words of the clip. It's off while a reference song is set, because a voice can't follow a given score.
- **Style** has two switches, **In the reference slot** and **As an earlier chat turn**. Use either or both.
- **Passage** shows which 20 seconds are taken: the program's choice until you open it and drag the window over the waveform. Press play to hear them. A voice ends where the singing pauses, so it can be a little shorter. **Choose automatically** goes back.

Both need Flash and the audio encoder. The [CLI guide](CLI.md#voice-and-style-references) has more on what to expect.

## The score

Read, edit and export the melody and chords of a song, and make a new song from your changes.

<details>
<summary>GIF · Change A to Amaj7 in ABC and check the chord on the staff (16 s)</summary>

<p align="center"><img src="images/flash-score.gif" alt="Change A to Amaj7 in ABC and check the chord on the staff" width="100%"></p>

</details>

A song made with **Score + audio** or **Score** has a musical score, shown in **Score** in three views:

| View | Shows |
| --- | --- |
| **Roll** | A piano roll. Drag a note to move it, press Delete to remove it, double-click to add one. |
| **Staff** | Sheet music |
| **ABC** | The score as text, in [ABC notation](https://abcnotation.com/). Edit it and press **Apply changes**. |

The play button under the score plays the notes alone, without the song.

| Button | What it does |
| --- | --- |
| **Generate audio** | Makes a new song that follows the score as it is now, with your edits |
| **Redo from this bar** | Keeps the score up to the bar at the play position and writes the rest again |
| **Import** | Loads a score from an `.abc` file |
| **Export ABC** / **Export staff SVG** | Saves the score as ABC text, or the sheet music as a picture |

## Cover a song

A cover keeps a song's melody and chords and gives it a new arrangement.

<details>
<summary>GIF · Add a reference song and raise the vocal by an octave (13 s)</summary>

<p align="center"><img src="images/flash-cover.gif" alt="Add a reference song and raise the vocal by an octave" width="100%"></p>

</details>

1. With Flash selected, click **Reference song** and pick **Choose from the library…**, or drag a song from the library there. To inspect or edit its score first, click **Make a cover** in **Current song**. To cover a score you already have, choose **Paste ABC** in the same menu and paste ABC notation with a `K:` line and complete bars, or drop an `.abc` file there; the cover lasts as long as the score plays. The reference stays when the page is reloaded.
2. Describe the new arrangement and check the lyrics. Flash fills an empty lyrics box if the song has lyrics. Adjust the vocal register if needed.
3. Press **Generate**.

To cover a recording of your own, pick **Choose an audio file** in the same menu.

A song that was generated with a score is covered directly. Any other song has to be turned into a score first, which needs SheetSage2, a separate download. The first time, the page shows the steps to install it; [COVER.md](COVER.md) has them too.

## The Studio

The Studio is the part of [the editor](#the-editor) that works on the stems of a song (vocals, drums, bass and others): listen to them, transcribe them to MIDI, sing the vocal in another voice or with new words, and save the result as a new song. It works for every song in the library, generated or uploaded, once it has finished.

<p align="center"><img src="images/editor-stems.jpg" width="900" alt="The editor with a song taken apart: its picture above, the stems on tracks of their own, and the notes and words of the vocal below"></p>

1. Install a separation model: in the desktop app's Setup, choose **Stems** in the **Model library** (**To MIDI**, **Voice change**, **Singing synthesis** and **Speech to text** list the other Studio models); from a checkout, see [Stem separation](AUDIOCPP.md#stem-separation) and [Studio tools](AUDIOCPP.md#studio-tools). Each model shows its license, and the license applies to what it makes.
2. In **Current song**, click **Stems**. Choose a **Separation model** and click **Separate**. HTDemucs is chosen first, then BS-RoFormer. HTDemucs takes about 8 s for a three-minute song on an M5 Max. DeFormer gives 12 stems (guitars, keys, strings, wind and more) but is slow on a Mac: on the same M5 Max it works through about one second of audio every 7.3 s, some 22 minutes for that song, and DeFormer-S about 9 minutes (3.1 s per second). It is meant for a GPU, and the model list marks it slow with its estimate for the song. The stems are kept with the song as Opus, so the next visit opens them at once. While a model works, a bar at the bottom counts the chunks it has finished and, after a few, estimates the time left. The estimate only counts down; a step the model cannot count, or one whose count has stopped moving, shows the time so far instead.
3. The stems then lie on tracks of their own under the song, which stays there turned off. Your work is kept as a project: **Stems** opens the same one the next time.

Select the song or a stem to see on the right what can be done with it.

| Control | What it does |
| --- | --- |
| **Listen to**: **Original** / **Stems mix** | Plays the song itself, or its stems as you mixed them, from the same place |
| **S** / **M** and the slider | Solo, mute and volume, beside the name of each track |
| Mixer button over the timeline | Opens a strip for each sound track, with fader, pan and level, and one for the whole mix |
| **Edit notes** | Opens the piano roll under the timeline (see below) |
| **Transcribe lyrics** | Opens the words of the vocal beside its notes |
| **Change the voice…** / **Replace with synthesized singing…** | See [Change or clone a voice](#change-or-clone-a-voice) |
| **Download** | Saves the stem in the song's download format (FLAC, MP3, WAV, AAC, Opus or Ogg Vorbis) |
| **Export** | **WAV** saves the mix as a file, **New song** puts it into your library |

Stems are cut, moved, faded and changed like any other clip.

### The piano roll

**Edit notes** opens the notes of a stem in a piano roll under the timeline; drag its top edge to make it taller. Drums get one row per drum (kick, snare, hi-hat and so on) instead of a keyboard. When a transcription found several instruments, buttons by the title choose which one to edit.

| Do this | To |
| --- | --- |
| Drag a note | Move it in time and pitch; the time snaps to the **Snap** grid |
| Drag a note's right edge | Change its length |
| Double-click | Add a note, or delete the one under the pointer |
| Pencil tool | Draw notes by clicking |
| Drag on empty space | Select the notes inside; Shift-click adds or removes one |
| Delete / ↑ ↓ / ← → / ⌘Z | Delete, transpose, nudge and undo |
| Click a key | Hear that note |
| Wheel / ⌘ + wheel | Scroll / zoom; the strip at the top shows the whole song and where you are |
| Click the ruler | Move the play position; **Follow** keeps the roll on it |

**Save notes** keeps your edits with the track; the transcriber's own notes are kept too, and **Revert** goes back to them. **Transcribe to MIDI** starts again from the recording. **Export MIDI** and **Export ABC** save the notes as they are now.

**Audio** / **MIDI** plays the recording or the notes as they are now, on the instrument chosen beside it. **Put on a track** turns the notes into sound on a track of its own and turns the recording off; when you save changed notes, that track changes too.

**Separate again** with another model replaces the stems; if that fails or you cancel it, the earlier stems stay.

### Transcribe to MIDI

The **Transcriber** lists the transcription models that are installed ([Studio tools](AUDIOCPP.md#studio-tools)), plus a SheetSage2 score when [SheetSage2](COVER.md) is set up. Each track starts with the model suited to it, and you can pick another:

| Track | First choice | Then |
| --- | --- | --- |
| Vocals | ROSVOT | MuScriptor, dettato |
| Drums | dettato | MuScriptor |
| The whole song | SheetSage2 score | dettato, MuScriptor |
| Other instruments | MuScriptor | dettato, SheetSage2 |

The notes are kept with the track. **Export MIDI** saves every instrument the model found; drums go on the General MIDI drum channel.

On a vocal track only the voice is kept: when the model names several instruments, its voice part stays, and notes outside the sung passages are dropped. The note by the title says how many were kept, for example 592 of 599. [Studio tools](AUDIOCPP.md#studio-tools) describes how the sung passages are found.

### Lyrics

A vocal track's piano roll has a **Lyrics** panel beside it. Choose a lyrics model and click **Transcribe lyrics**: the words come back as timed lines, the line being sung is marked while the song plays, and clicking a line moves there. Qwen3-ASR hears 30 languages and Chinese dialects; on an M5 Max it took about 12 s for a three-minute song. **Sing these lyrics with a new voice** opens **Replace with synthesized singing** with these lines as the words, and a song without lyrics of its own starts from them too.

<a id="a-new-voice-or-new-words"></a>

## Change or clone a voice

Give the vocal of any song another voice, or have it sing new words. A short recording is enough to clone a voice: nothing is trained, and it all runs on this computer.

<p align="center"><img src="images/editor-voice.jpg" width="900" alt="Changing the voice of a vocal in the editor: the model, the reference recording and the pitch"></p>

1. In **Current song**, click **Stems** and separate the song, so that its vocal is a track of its own.
2. Select the vocal and choose **Change the voice…** or **Replace with synthesized singing…** on the right.
3. Under **Reference voice**, choose another song you have separated, or **Upload a recording**, and press **Start**.
4. The new voice gets a track of its own and the earlier one is turned off. Compare them by turning clips on and off (V), then choose **Export** and **New song**.

Both keep the accompaniment.

- **Change the voice** keeps the melody, the words and the timing and gives the vocal the voice of a reference. SoulX-Singer SVC is the default; Seed-VC is the other choice.
- **Replace with synthesized singing** sings the lyrics again on the vocal's melody with SoulX-Singer SVS, in the reference's voice. The lyrics start as the song's and can be edited. For now it sings Mandarin and vocables such as oh, yeah or la; other English words are listed so you can change them. It also needs ROSVOT, which reads the notes.

Both clone a voice zero-shot, from the reference alone, with no training. The reference voice is the vocal of another song you have separated, or a recording you upload. For an uploaded recording, singing synthesis also asks for the words it sings. **Pitch shift** moves the new voice by semitones. On an M5 Max, for a 172 s song, a new voice took about 170 s with SoulX-Singer and 437 s with Seed-VC, and new singing about 165 s. The page shows each step while it runs, and **Cancel** stops it.

The models are in the desktop app's **Model library** under **Voice change** and **Singing synthesis**; from a checkout, see [Studio tools](AUDIOCPP.md#studio-tools). Use a voice only when the person it belongs to has agreed.

## Artwork

Every song comes with a cover drawn from its own sound. **Change artwork** in **Current song** replaces it with a picture of yours, or with new ones drawn by an image model on this computer; nothing is sent anywhere. The **Visuals** tab, beside **Songs**, **Speech** and **Sounds**, starts from there too: choose a song and **Image** or **Video**.

<p align="center"><img src="images/artwork-window.jpg" width="900" alt="The artwork window: twelve styles, the scene to draw and four pictures drawn for the song"></p>

1. The first time, choose an image model and download it. The drawing engine, [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp), comes with it. In the desktop app, the model library in Setup can install both beforehand: choose the use **Artwork**.
2. Choose a style. One that suits the song's genre is already chosen.
3. **Picture** says what to draw. It is suggested from the title, the description and the lyrics; **Another idea** suggests a different one, and you can write your own. Left alone, each of the four pictures shows another scene.
4. **Draw 4** draws them one after another. Click a picture to use it as the cover. All of them stay with the song, and **Restore the original** brings the first cover back.

| Model | Download | Steps | License |
| --- | --- | --- | --- |
| **FLUX.2 klein 4B** (recommended) | 5.3 GB | 4 | Apache-2.0 |
| **FLUX.3 Image Klein** | 6.3 GB | 16 | FLUX Kommunity License: free commercial use has a revenue limit |
| **Z-Image-Turbo** | 6.7 GB | 8 | Apache-2.0 |

These are three of the 39 image models on offer. [Image models with sd.cpp](SDCPP.md) covers the others, your own models, and how to update the engine or go back.

Songs come first. While one is being made, pictures wait; a picture that is being drawn when you start a song is drawn again afterwards. The music models stay loaded. With FLUX.2 klein a 1024 × 1024 picture took 5.4 seconds on an NVIDIA H100 with the engine we install and used up to 3.4 GB of its memory; limited to 2.2 GB, it took as long. That engine runs on Windows and Linux PCs with a GPU driver that supports Vulkan, and on Apple silicon with macOS 26 or later. Linux needs glibc 2.38 or later (Ubuntu 24.04, Debian 13) and the packages `libvulkan1` and `libgomp1`, which a desktop usually has. On another computer, build `sd-cli` yourself and set `ACEMUSIC_SD_CLI` to it.

## The editor

**Editor** in **Current song**, or the timeline button at the top of the page, opens a timeline with as many tracks as you need: songs and their stems, speech and sounds, videos, pictures, texts and [themes](#music-videos). It saves by itself.

<p align="center"><img src="images/editor.jpg" width="900" alt="The editor: a title over a theme, with the vocals and the instrumental of the song on tracks of their own"></p>

1. Put things on the timeline. On the left, **Media** takes your own videos, pictures and sounds, many at once, and keeps them there until you need them, **Audio** has your library, **Text** has styles for titles and lyrics, and **Themes** has the pictures drawn from the sound. A click plays a thing in the player. Drag it to its place, or press **+** on it to put it at the playhead.
2. Arrange them. The first video track is the main track: its clips lie one after another without gaps, and a clip dragged elsewhere makes the others move over. Drag the ends of a clip to trim it. Clips catch on each other, on markers and on the beats; hold ⌘ or Ctrl to switch that off.
3. Select a clip to change it on the right, under **Video**, **Audio**, **Speed**, **Animation** and **Adjust**. A video keeps its sound; **Extract audio** in its right-click menu makes it a clip of its own.
4. Select nothing to set the picture's shape (16:9, 9:16, 1:1, 4:5, 3:4, 4:3 or 21:9), its background color, the frames per second and the master volume. Select the name of a track for its volume, pan, tone, compression and reverb.
5. **Export** writes an MP4 from 480p to 4K at 24 to 60 frames per second, with the bitrate and the codec you choose. It also writes the sound alone, the captions, or the picture at the playhead, or puts the sound into your library as a **New song**. With a range selected (I and O), it can write just that part.

The list of projects has a menu on every card to rename, duplicate or delete it.

| Key | What it does |
| --- | --- |
| Space | Play or pause |
| ⌘B or Ctrl+B | Split at the playhead; with Shift, on all tracks |
| Q / W | Delete what is left or right of the playhead |
| Delete | Remove; on the main track the gap closes |
| A / B | Select / split mode |
| ← → | One frame; with Shift, a large step |
| ↑ ↓ | To the cut before or after |
| J / K / L | Play backward, stop, play forward |
| ⌘C, ⌘X, ⌘V | Copy, cut, paste; with Shift, ⌘C and ⌘V copy a look |
| ⌘G | Group; with Shift, ungroup |
| ⌘⇧S | Extract or restore the audio |
| V | Turn a clip off or on |
| M | Marker |
| I / O | Start and end of a range |
| P / N / S | Main track magnet / snapping / preview axis |
| ⌘Z or Ctrl+Z | Undo |

These are the shortcuts of CapCut. The keyboard button at the top shows all of them and switches to the set named after Premiere Pro. Click one of them and press other keys to change it. On Windows and Linux, Ctrl takes the place of ⌘.

### Transitions

1. Put two clips next to each other on the same track, or split one with ⌘B.
2. Open **Transitions** on the left. Rest the pointer on one to see it, then drag it onto the cut, or press **+** to put it on the cut nearest to the playhead.
3. A badge on the cut shows it. Drag its sides to change how long it takes, or select it to set the **Duration** on the right, press **Apply to all** or delete it.

There are 19: dissolves and fades, camera moves, slides and wipes, and glitches. How a single clip comes, goes and moves in between is under **Animation**. In a transition, the sound of the two videos fades over as well.

### Cut and arrange

- **Main track magnet** keeps the main track without gaps, and **Linkage** moves texts and sounds along with the clip they lie over. Both are switches at the right of the toolbar.
- The button beside the shape under the picture sets the **Preview zoom**; ⌘ or Ctrl with the wheel does the same.
- **Reverse**, **Mirror**, **Rotate**, **Crop** and **Freeze** are in the toolbar. A freeze frame takes three seconds.
- **Split by shot**, under **Basic** in the right-click menu of a video, cuts it where one shot ends and the next begins.
- Right-click a clip to **Replace** its file, group it, extract its audio, turn it off without removing it, or copy its look to other clips.
- **Speed** goes from 0.1 to 100 times, or changes along a **Curve** with six ready ones. A voice keeps its pitch up to four times the speed, unless you turn on **Pitch follows speed**.
- **Auto beats** in the toolbar marks the beats of a sound or video, and clips catch on them. **M** adds or removes a mark on the selected sound.
- **New compound clip** (⌥G, or Alt+G) makes one clip of the selected ones, with their pictures and sounds. Double-click it to edit what is inside; the names above the timeline lead back out. Copies of it change together. ⌥⇧G takes it apart.
- The microphone in the toolbar records your voice at the playhead, after a countdown of three.
- **Marker** keeps a place on the ruler. Drag it, name it on the right, and clips catch on it.
- Drag the line on a selected sound to change its volume; a double click adds a point to it. **Normalize loudness** makes the selected clips equally loud.
- Drag the diamonds of a clip to move its keyframes. Right-click one to choose how the value goes on: smooth, even, slow start, slow end or hold.
- Texts have size, spacing, line height, bold, italic, underline, outline, plate and shadow. Double-click a text on the picture to write there. Under **Animation**, **Typewriter** and **By letter** bring it in one letter after the other.
- Select several clips to change what they have in common at once.

### Captions

**Auto captions** at the top of **Text** writes down what is said on the timeline, or what is sung in a song, and puts each line at its time. A recognition model runs on this computer for it; nothing is sent anywhere.

1. Open **Text** and press **Start** under **Recognize speech** or **Recognize lyrics**. The first time, get a recognition model there.
2. The captions lie on a track of their own. Select one and open **Captions** on the right for the list of all of them: correct the words, press Enter to split a line and Backspace at its start to join it, or find and replace. **Apply to all captions** gives the others the same look.

**Import a caption file** takes SRT, VTT, LRC and ASS files.

To listen to one clip alone, right-click it and choose **Recognize speech**.

### Tracks, masks and effects

A higher track lies over a lower one: pictures, videos, texts and effects in any order you like, with the sounds below them.

- **Add track** above the names of the tracks adds one for video or pictures, text, effects or sound. A clip dropped between two tracks gets a new one there. Right-click a track or a clip for everything else.
- Drag a track by its name to move it up or down, or press Alt and ↑ or ↓ on its name.
- **Effects** on the left has 21, such as blur, glow, old film and glitch. An effect changes everything under it for as long as its clip lasts. **Shake**, **Zoom pulse** and **Flash** move to the beat of the song.
- **Filters** on the left has 18 looks. The plus lays one over the film; dragged onto a clip, it changes that clip alone. **Adjust** on the right has temperature, tint, highlights, shadows, sharpening, grain and more, and **Apply to all** gives every clip the same.
- **Chroma key** takes a color such as a green screen out of a clip: press **Pick a color**, then the color in the picture.
- Every clip and every effect can have a **Mask**: linear, band, circle, rectangle, heart, star or a shape you draw with the **Pen**, with a soft edge, or inverted. Drag its handles on the picture. With the pen, click to set points and drag to bend the line; a click on the first point closes the shape.
- On the picture, pull a corner of the selected clip to scale it and the round handle to turn it. The right side also has **Blend mode**, **Flip** and **Crop**.
- The diamond beside a value adds a keyframe at the playhead. Move the playhead, change the value, and it moves from one to the other. Masks have keyframes too.

### Make clips on the timeline

The **AI** tab asks a model for speech, a sound, music, a picture or a video, and puts the result on the timeline. Choose the **Model** at the top: those on this computer, or an online one with your own API key.

- **Add a part** makes several at once. A video can **Go on from the last part**, so that people and places stay alike.
- You can go on editing while it works. The clip has its place already.
- **Make again** makes another version. All versions stay under **Takes**.

### Songs, stems and lyrics

- Select a song and choose **Separate** on the right to get every stem on its own track. Notes, new voices and the mixer are described in [The Studio](#the-studio).
- **Add lyrics** puts the words on the timeline, line by line. They need their times first: select the vocal and choose **Transcribe lyrics**.

### Work with agents

[AI assistants](#ai-assistants) can edit the same project while you have it open. You see who is at work and what each one changed, and you can go on yourself. Changes to different clips are all kept; when two change the same one, the second is told. **Draw with code** adds a picture made by a short program, which an agent can write for you. The commands are in [the agent skill](../skills/acemusic/SKILL.md#edit-a-film-on-many-tracks).

Drawing and exporting happen in the browser, so you need a recent Chrome, Edge or Safari, or the desktop app, and the page has to be opened at `localhost` or over https.

## Music videos

**Video**, beside **Stems** in **Current song**, turns any finished song in the library into a music video. It works for generated and uploaded songs. There are two ways, and one film can use both:

- **Drawn from the sound.** Your graphics card draws the beats, the notes and the sound of the song as it plays. Nothing is downloaded and you see it at once. The rest of this section describes it.
- **[Made by a model](#video-clips-made-by-a-model).** A video model, on this computer or of an online service, makes clips of a few seconds from a picture you describe, and they are cut to the song.

The **Visuals** tab, beside **Songs**, **Speech** and **Sounds**, starts from there too: choose a song, **Video**, and one of the two.

<p align="center"><img src="images/music-video-page.jpg" width="900" alt="A music video in the editor: the themes on the left, and the colors and filter of the chosen clip on the right"></p>

1. **Video** opens the song in [the editor](#the-editor), with themes that suit it already laid out on its sections and beats. Cuts you made in an earlier version are carried over.
2. To choose more yourself, begin in **Visuals** › **Video** › **Drawn from the sound**: pick the themes in the order you want them, or **Random mix** for five, the shape, and the whole song or its best 15, 30 or 60 seconds. There are 41 themes, from a Christmas tree and a night train to a synthesizer and the look of the Flash launch film.
3. Press play to watch it with the song. To show another theme, remove a clip and put one from **Themes** in its place.
4. Select a clip to change its **Colors**, or to redraw it with a **Filter** as ASCII characters, one-bit pixels or an old picture tube.
5. **Export** saves the film. FFmpeg is not needed.

The themes under **The song's pictures** are made of the pictures drawn for the song, or of its cover when there are none:

| Theme | What you see |
| --- | --- |
| **Inside the picture** | A camera drifts into each picture; its near and far parts move apart and its lights answer the drums |
| **Gallery** | All the pictures on the wall of a dark hall, mirrored in a wet floor |
| **City of light** | The picture as thousands of blocks that rise with the bands of the sound |

To have more than a cover, draw some with [Artwork](#artwork) in the shape of the film, or with **Make** › **Picture** in the editor.

The themes under **Real data** show nothing but the numbers of the song:

| Theme | What you see |
| --- | --- |
| **Note ball** | A ball that lands on a plank at every note as it is sung; the plank's place is the pitch |
| **The song as numbers** | Every music token the model wrote, lit as it sounds |
| **The song's path** | The latent reduced to its three strongest directions, drawn as one line |
| **Self-similarity** | How alike every two moments of the song are; what repeats is a ridge beside the diagonal |
| **Phase space** | The waveform plotted against itself about two and four milliseconds later |
| **Terminal** | The request, the score, the tokens, the latent and the spectrum of the moment |

In these and in **Flash writing a song**, the notes, tokens and latent are what the model wrote. The score is matched to the recording first, because a model may sing it up to a few seconds earlier or later than written. For uploads and songs of other models, and where the recording does not follow the score, they are worked out from the sound.

### Video clips made by a model

In **Visuals** › **Video** › **Made by a model**, for a whole song at once. In [the editor](#the-editor), **Make** › **Video** makes one clip where you want it.

1. Choose a **Video model**. The list has the [online models](#video-models-of-an-online-service), which need your own API key, and the models that run on this computer, with a button to download the ones that are not here yet. In the desktop app, Setup can download one beforehand: choose the use **Video generation**.
2. Describe what to see and what moves. Your words are sent to the model as they are. Left empty, each clip shows another scene that suits the song.
3. Open the **Style guide** for ideas: 48 example pictures of styles, atmosphere, camera and motion. Choosing one writes its sentence into the description, where you can change it; choosing it again takes it out. With sentences from the guide alone, the scenes still come from the song.
4. To set a picture in motion, choose it as the **Start frame**. Take one drawn with [Artwork](#artwork) or a file of your own. An online model can also end a clip with an **End frame**.
5. Under **More options** choose the number of clips and the shape, and for an online model the length of a clip.
6. **Make a music video** lays the clips out on the sections and beats of the song and opens [the editor](#the-editor), where you can cut them or put themes between them.

| Model | Download | A clip | Measured on an H100 | License |
| --- | --- | --- | --- | --- |
| **FastWan 2.2 5B** (recommended) | 10.5 GB | 5 s, 832 × 480 | 29 s, 5.3 GB | Apache-2.0 |
| **FastWan 2.2 5B 720p** | the same files | 5 s, 1280 × 704 | 93 s, 7.4 GB | Apache-2.0 |
| **LTX-2.3 distilled** | 25.6 GB | 5 s, 1280 × 704 | 98 s, 11.6 GB | LTX-2 Community License: free commercial use has a revenue limit |
| **MiniMax H3 Flash** | 33.1 GB | 5 s, 864 × 480, with sound | 96 s, 11.8 GB | [MiniMax H3 Community License](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) |
| **MiniMax H3 Flash 768p** | the same files | 5 s, 1344 × 768, with sound | 426 s, 23.7 GB | the same |
| **MiniMax H3** | 35.5 GB | 5 s, 864 × 480, with sound | 268 s, 11.6 GB | the same |

The figures are for one clip with the engine we install, with a memory limit set. A slower card takes longer, up to many minutes a clip, and we have not measured other computers. LTX-2.3 is the most detailed and stays closest to a picture it begins with, but it moves less. Clips wait while a song is made, stay with the song, and are listed in the library under **Videos**. MiniMax H3 makes sound along with the picture and keeps it in the clip's file; a music video uses the picture only. The other models make no sound.

**MiniMax H3** has open weights and runs on this computer; it is also offered online below. **MiniMax H3 Flash** is a smaller version by Video Rebirth that needs six steps.

#### Video models of an online service

Without a strong graphics card, a provider can make the clips with your own API key. Enter it in **Settings** › **Providers**. If you select **Make video clips** without a key, the page takes you there and back. One key is enough. On a Mac the online models come first, because one clip on a Mac's own GPU can take more than half an hour.

| Provider | Models | Its key |
| --- | --- | --- |
| **fal.ai** (recommended) | Seedance 2.6 Flash, Seedance 2.6, Kling 4.0, Wan 3.0, MiniMax H3, MiniMax H3 Max, Veo 3.1 Fast | [fal.ai](https://fal.ai/dashboard/keys), or `FAL_KEY` |
| **OpenRouter** | Seedance 2.6 Flash, Seedance 2.6, Wan 3.0, MiniMax H3, MiniMax H3 Max, Veo 3.1 Fast | [OpenRouter](https://openrouter.ai/settings/keys), or `OPENROUTER_API_KEY` |
| **Replicate** | Seedance 2.6 Flash, Seedance 2.6, Kling 4.0, MiniMax H3, Veo 3.1 Fast | [Replicate](https://replicate.com/account/api-tokens), or `REPLICATE_API_TOKEN` |
| **WaveSpeedAI** | Seedance 2.6 Flash, Seedance 2.6, Kling 4.0, Wan 3.0, MiniMax H3, Veo 3.1 Fast | [WaveSpeedAI](https://wavespeed.ai/accesskey), or `WAVESPEED_API_KEY` |
| **火山方舟 Volcengine** (China) | Seedance 2.6 Flash, Seedance 2.6 | [Volcengine](https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey), or `ARK_API_KEY` |
| **BytePlus ModelArk** | Seedance 2.6 Flash, Seedance 2.6 | [BytePlus](https://ai.byteplus.com/ark/region:ap-southeast-1/apiKey), or `BYTEPLUS_ARK_API_KEY` |

- **Several keys.** The provider marked **Used first** makes the clips; **Use first** chooses another. A model that provider does not have goes to the next one with a key.
- **What it costs.** The provider charges your account for every clip at its own prices; **See prices** leads there. Clips are made one after another, so stopping saves the ones not begun. One already begun may still be charged, and at OpenRouter and WaveSpeedAI it always runs to its end.
- **What is sent.** Your description, or the scene chosen for the song, and the start and end frames. The song and its lyrics are never sent.
- **Your key** is kept in `keys.json` beside the settings, readable by your user account only, and is sent only to its own provider. It is never shown again and is not in the log. **Remove key** deletes it.

Clips are 720p. Seedance, Kling and Wan make up to 15 seconds here; Veo makes 4, 6 or 8 and no square ones. We wrote this from the providers' documentation and tested it against stand-ins, not yet with a paid account.

## The library

Every song you make or upload is kept here. Search, sort and group them, or download several at once.

<details>
<summary>GIF · Browse covers and search by title (11 s)</summary>

<p align="center"><img src="images/flash-library.gif" alt="Browse covers and search by title" width="100%"></p>

</details>

| Control | What it does |
| --- | --- |
| **All**, **Songs**, **Speech**, **Sounds**, **Images**, **Videos** | Shows one kind of result. Pictures drawn together are one entry; a click opens them, or plays the video |
| **All models** | Shows what one model made. The menu appears once there are results of two models |
| Search | Finds songs by title, description, lyrics or seed |
| **Upload audio** | Adds an audio file of yours, up to 300 MB |
| Workspace menu | Shows one workspace. Workspaces keep projects apart. |
| **⋯** | Creates, renames and deletes workspaces and playlists |
| **All songs** | Shows one playlist |
| **Newest** / **Oldest** / **Most liked** | The order |
| **List** / **Covers** | Rows, or a grid of cover images |
| **Select** | Marks several songs: click them, Shift-click for a range, or press **Select all**. **Download N** saves up to 200 of them as one ZIP in the chosen download format, and **Delete N** removes them; N is the number of marked songs. |

A click on a song makes it the current song. In **Current song**, **Workspace** moves the song to another workspace and **Playlists** adds it to playlists or removes it. **Comment**, under the lyrics, keeps a note about the song for yourself: it is saved as you type, shown under the song in the library, and found by the library search.

In **Current song**, choose **Delete song**, or press the bin on the song's row in the library, and confirm to permanently remove the song, its library files and all playlist entries. Copies you downloaded stay on disk. A song that is still being made can be deleted once it has stopped or finished.

The songs are files in the audio folder shown in **Settings**. They stay there when ACE Music is updated or removed.

## Settings

Open **Settings** at the top right. The groups on the left hold one subject each.

<p align="center"><img src="images/app-settings.png" width="900" alt="The Settings window: nine groups on the left, Models open on the right"></p>

<p align="center"><b>Settings.</b> Changes under <b>Models</b> and <b>Storage</b> take effect with <b>Save and restart the service</b>. Everything else applies at once.</p>

| Group | What it holds |
| --- | --- |
| **General** | The language; **Reduce motion and disable smooth scrolling**, which scrolls at once and stops the glow of the player; the [download source](INSTALL.md#download-sources); in the desktop app, **Show after minimizing or closing**, your [desktop pet](#the-desktop-pet) and **Quit completely** |
| **Models** | **Use the recommended configuration** follows what was chosen for this computer's graphics card. **Choose my own** lets you pick streamed or staged generation and, with an NVIDIA card, the language model's precision and the memory-saving switches. Staged generation writes the whole song before rendering any audio: it needs less memory, and you hear nothing until the end. **Turn automatic configuration off** starts the service with its own defaults. |
| **Models** · **Passes through the core** | How often each token goes through the shared layers of Flash's language model: 1, 2 or 3. The default is 2. |
| **Models** · **Advanced · Inference engine** | The inference engine, the [audio.cpp version](AUDIOCPP.md#update-or-roll-back) and the [sd.cpp version](SDCPP.md#update-or-roll-back) |
| **Providers** | The API keys of the [ACE Music API](#songs-made-online) and of the [online video models](#video-models-of-an-online-service), and which provider is used first |
| **Storage** | Where the model files are, and where songs are kept |
| **Updates** | **Check for a new version at start**, **Check now** and, in the desktop app, **Download updates automatically** |
| **AI assistants** | The [language model](#the-model-that-writes) that writes lyrics and runs the [assistant](#the-assistant), on this computer or [online](#online-language-models) with your own key; [connect ChatGPT, Claude](#ai-assistants) and others |
| **Logs and feedback** | [Report a problem](#report-a-problem); read, copy and export the log |
| **Advanced** | **Performance profile** measures how fast this computer makes songs ([PROFILE.md](PROFILE.md)). **Runtime & hardware** shows the graphics card, its memory, the backend, the precision and the start-up time. In a browser, **Stop the service** is here. |
| **About** | The version, and links to the website, the guide, GitHub, Hugging Face and Discord |

In the desktop app, **Models** also opens Setup, to add, change or repair models.

Saving restarts the service, which loads the models again. It is refused while a song is being generated.

## AI assistants

ChatGPT, Claude, Cursor and Gemini CLI can use ACE Music for you: they write songs, draw covers and make music videos on this computer when you ask them in their own window.

1. Open **Settings** › **AI assistants**. The ones found on this computer are listed. The first time, a line above the song form offers it too.
2. Press **Connect**. This puts the ACE Music [skill](../skills/acemusic/SKILL.md) into the assistant's skills folder and changes none of its settings.
3. Start a new conversation and ask, for example, *Use ACE Music to write a folk song about going home in winter, then make a music video for it*.

In the Claude app this works in **Code**, where Claude can run programs on your computer. An assistant may ask before it runs a command. **Disconnect** takes the skill out again. For an assistant that supports MCP instead, the page shows the command to enter.

### The assistant

ACE Music has an assistant of its own. Press **Assistant** at the top of the page, or in the [editor](#the-editor), and say what you want:

- *Write a song about summer at the sea, something light.*
- *Turn this song into a jazz version, sung by a man.*
- *Draw a cover for my latest song and make a music video from it.*
- *Add a 3-second title at the start.*
- *What can I install to make video clips on this computer?*

It does the work with the models you have. Every step is shown, and a finished song, picture, film or project appears in the conversation, where you can play or open it. The assistant knows what you have open, so "this song" and "this clip" are enough. With **+** below the text, or by dropping files, you give it songs, recordings or up to four pictures to work with, and choose [skills](#skills-for-the-assistant).

- **It works with the language model you choose** below the text: one [on this computer](#the-model-that-writes), without the internet, or an [online one](#online-language-models). You can change it in the middle of a conversation.
- **It can install models.** Before a download it names the model, the size and the license, and asks you. Models that need an account or a token of their own are still set up in **Settings** or Setup.
- **It can use models you already have.** Write where the folder is, such as `D:\Models`. It asks you, and the service starts again with that folder. You can also enter it in **Settings** › **Storage**.
- **It works with your pictures.** It can make one the cover of a song or put it into your project. A model that can see also looks at it; for one that cannot, the panel says so.
- **It asks before anything is charged to your account**, and says what it would order.
- **It can change the model that makes the songs.** The service then starts again by itself, and the conversation goes on when the model is ready. This has to wait while something is being made or downloaded.
- **Go on writing while it works.** It reads your message at its next step. **Stop** ends its work.
- **Your conversations are kept** on this computer, in the folder `assistant` beside your songs. The list at the top of the panel opens, renames and deletes them.

It never deletes a song, a project or a model, and it cannot open files on your computer, except what you attach and the skills you add, or run other programs. What it changes in a project can be undone like your own changes.

#### Skills for the assistant

A skill teaches the assistant a way of working, such as your own style of lyrics or the steps of a series of videos. It is a folder with a file `SKILL.md` that begins with a name and a description, in the format of [Agent Skills](https://agentskills.io/specification):

```markdown
---
name: city-pop-lyrics
description: Lyrics for city pop. Use when a song should sound like Tokyo in the 1980s.
---

Write short lines with pictures of the city at night…
```

Press **+** › **Add a skill** and choose the folder. A folder that holds several skills adds all of them. The assistant always knows the name and description of each skill and reads the rest only when a wish calls for it. To make sure that it uses one, choose it under **+**; it then goes with your next message.

ACE Music keeps a copy in the folder `skills` beside its settings, and adding a skill with the same name replaces it. The bin beside a skill removes the copy. Scripts in a skill are not run. A skill is an instruction to the assistant, so add only those you trust; it still asks before downloads and before anything is charged.

Some models of other programs can write but not use tools; the list says so. Small models make mistakes, so look at what they did.

### With the ACE Music API or the online MCP

There are two ways to let an assistant make songs with ACE Music V1 and V1.1 Preview:

| | This program with the [ACE Music API](#songs-made-online) | [ACE Music MCP](https://acemusic.ai/mcp/) |
| --- | --- | --- |
| Set up | Choose the online model here, then **Connect** or `acemusic mcp` | Add `https://acemusic.ai/mcp` in the assistant and sign in |
| Runs in | Assistants on this computer | Also chats on the web and on a phone |
| Pays with | Your API key, per song | The credits of your acemusic.ai plan |
| Songs are kept | On this computer, with artwork, Studio and music videos | In your library on acemusic.ai |

While an online model is chosen, `acemusic mcp` orders nothing until the assistant confirms that you agreed to pay for the song. A paused song is fetched, not ordered again.

## The desktop pet

Minimize or close the window of the desktop app and a pet takes its place on the desktop. It dances to the beat of your songs while ACE Music keeps running.

<p align="center"><img src="images/desktop-pets.jpg" width="900" alt="The 24 pets with their names and their music"></p>

The first time, it hatches from an egg, and a card tells you who it is: its own number, its birthday, its music and how rare it is. There are 24 kinds. Yours fits the songs in your library; while the library is empty, chance decides. Its size, colors, pattern and what it wears are drawn with it, so two of a kind seldom look the same. One egg in 64 holds a shiny one.

<p align="center"><img src="images/desktop-pet-cards.jpg" width="900" alt="Three profile cards: a Mochi, a shiny Vixa and a Momo, each with number, birthday, size, color, pattern and clothes"></p>

You have one pet at a time. It is shown under **Settings** › **General**; click it for its card. **Draw again** replaces it with another kind. That works twice, then the pet stays.

| You | The pet |
| --- | --- |
| Play a song | Dances on the beat, gets excited when the music does, and says each line of [synced lyrics](#lyrics-in-time-with-the-song) |
| Make a song | Waits with you, and cheers when the song is ready |
| Leave it alone for three minutes | Falls asleep |
| Click, stroke, carry or shake it | Tells you what is playing, likes it, dangles, gets dizzy |
| Point at it | Shows the buttons: previous, play, next, mini player and the window |
| Double-click it | Makes way for the window |
| Right-click it | Offers its card, the mini player, **Hide** and **Quit Completely** |

It grows with the music you hear together and with every song you make: after half an hour, two hours and six hours it wears something new on its head. Each kind also has one moment of its own, with a movement and words that no other pet has. Which one, you find out by living with it.

**Show after minimizing or closing** in **Settings** › **General** offers the **Mini player** instead, a small play bar that stays on top, or nothing at all.

## Stop ACE Music

While ACE Music runs, the models stay in memory so that the next song starts at once. Stopping it gives that memory back.

| You use | To stop |
| --- | --- |
| The desktop app | **Quit Completely**: in the menu of its icon in the menu bar or the tray, in the menu of the [desktop pet](#the-desktop-pet) (right-click), under **Settings** › **General**, or ⌘Q on a Mac. Closing the window does not stop it. |
| The page in a browser | **Settings**, **Advanced**, then **Stop the service**, and confirm. The page then says **The service has stopped** and can be closed. |
| A terminal | `acemusic service stop`, or Ctrl-C in the terminal that runs `acemusic serve` |

A song that is being generated when the service stops ends where it is; what it has is kept.

If none of these works, end the `acemusic` process with the system's own tool (Activity Monitor on a Mac, Task Manager on Windows, `kill` on Linux). The model processes it started end with it.

To use ACE Music again, open the desktop app, or run `acemusic service start` and reload the page.

## The desktop window and the tray

The icon in the menu bar on a Mac, or in the tray on Windows and Linux, is there as long as ACE Music runs. Closing the window does not end it.

| Action | Result |
| --- | --- |
| Close or minimize the window | The [desktop pet](#the-desktop-pet) or the mini player takes its place; the app and the service keep running |
| Click the icon | Shows its menu on a Mac, the window elsewhere |
| Icon menu, **Open ACE Music** or **Settings…** | Brings the window back |
| Icon menu, **Desktop Pet** or **Mini Player** | Puts the one or the other on the desktop, also after **Hide** |
| Icon menu, **Check for Updates…** | Looks for a new version |
| Icon menu, **Quit Completely** | Ends the app, the service and the models |
| Application menu, **Close client (keep service running)** | Closes the app; the page in a browser and the command keep working |
| Application menu, **Reconnect to service** | Goes back to the start screen and connects or starts again |
| Application menu, **Show last saved file** | Shows the last downloaded song or score in the file manager |

Downloads open the system's Save dialog. Links to other websites open in your browser.

Where the app keeps its Python environment, how upgrades work and how to build the app are in [desktop.md](desktop.md).

## When something is wrong

Find the message or the symptom on the left and what to do on the right.

| What you see | What to do |
| --- | --- |
| **Warming up** for a long time | The models are loading; the first load after a download is the slowest. If it does not finish, read `~/.config/acemusic/service.log`. |
| **Warm-up failed** | Click the state to read the cause. ACE Music has already tried settings that need less memory. Close other programs that use the graphics card and press **Try again**, or check under **Storage** that the model folder is the right one. |
| **Generate** is greyed out | The models are not ready yet; wait for **Ready** in the top bar |
| "The local service was updated; this page is still the older version" | Press **Reload page** |
| The browser cannot open the page | The service is not running. Open the desktop app or run `acemusic service start`. `acemusic ps` prints the address. |
| The computer runs out of memory | Under **Settings** › **Models**, choose staged generation or a smaller language model, or close other programs that use the graphics card |
| **Install SheetSage2 first** | Covers of songs without a score need it; follow the steps on the page or in [COVER.md](COVER.md) |

### Report a problem

When a song, picture, video or separation fails, a message says why. Press **Report a problem…** on it, or open **Settings** › **Logs and feedback** at any time.

The window that opens is already filled in with the error, the version, your system and the end of the log. Add what you were doing and change or delete anything you like. **Open GitHub** opens a new issue with this text, and nothing is public until you submit it there. **Copy** takes the full text, for example for Discord.

Your user name, personal folders, email addresses and keys are removed before the log is shown, copied or exported. When the service runs in a terminal, its log is in that window instead.
