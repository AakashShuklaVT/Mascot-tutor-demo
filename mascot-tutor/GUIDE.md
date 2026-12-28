# Talking mascot tutor: how it works

## Run it

You need [Node.js](https://nodejs.org) and Chrome or Edge. In this folder, run:

```
node server.mjs
```

Open http://localhost:4173 and press the yellow button. The first visit downloads the AI models, and the browser keeps them for next time.

## The big picture

```
Child speaks -> EARS -> BRAIN -> VOICE -> LIP SYNC -> 3D CHARACTER
               speech    text     text     mouth       moving
               to text   answer   to sound shapes      blend shapes
```

| Part | What we use | Licence | Download |
|---|---|---|---|
| Character | Lil Shark and Dogo Burger (VRM files) | CC0, public domain | 7 MB and 4 MB |
| 3D display | Three.js and three-vrm | MIT | small |
| Ears | Whisper base.en | Apache 2.0 | about 77 MB |
| Brain | Our own rules, plus Qwen3.5 0.8B (optional) | Apache 2.0 | about 470 MB |
| Voice and mouth timing | HeadTTS with the Kokoro voice | MIT and Apache 2.0 | about 90 MB |

There are no accounts, API keys or fees. The AI runs in the browser, so voices and questions are not sent to an AI company.

## Each part explained

### 1. The 3D model

Three things make a model able to talk:

- **Mesh:** the visible surface, with its colours.
- **Rig:** an invisible skeleton. Rotating its bones waves an arm or tilts the head.
- **Blend shapes** (also called morph targets or shape keys): saved versions of the face, such as "mouth saying ah" or "eyes closed". Each has a slider from 0 to 1, and the computer slides smoothly between them. **Without mouth blend shapes, a model cannot lip sync properly.**

**File types:** GLB is the standard 3D file for the web. VRM is a GLB made for characters. It uses standard names for bones and expressions, so the same code can drive any VRM character. That is why we chose it.

Code: `public/js/mascot.js`

### 2. Lip sync

A **viseme** is the mouth position for a sound. "P", "B" and "M" sound different but look the same (lips closed), so they share one viseme. The voice gives us 15 visemes with exact times, while VRM has five mouth shapes: `aa`, `ee`, `ih`, `oh`, `ou`. A small table converts one to the other:

```
"Map" -> PP (lips closed) -> aa (wide open) -> PP (lips closed)
```

About 60 times a second, the code checks how much audio has played, finds the current viseme and glides the sliders towards it.

**Every model needs tuning.** The shark's resting face is an open grin, so he has his own table, `SHARK_VISEMES`. The buttons under "Try the mouth shapes" are there to help with this.

### 3. The voice (text to speech, or TTS)

Kokoro is a small AI voice model. HeadTTS is a version that also reports *when* each sound happens, which lip sync needs. We ask it to speak slowly and then play it 12% faster, which raises the pitch and sounds more like a cartoon.

Until Kokoro is ready, the computer's built-in voice is used. That voice gives no mouth timings, so the code guesses from the spelling and the match is rougher.

Code: `public/js/voice.js`

### 4. The ears (speech to text, or STT)

The microphone records until the child goes quiet for 1.4 seconds. Whisper then turns the recording into text, and the recording is discarded.

Young children's speech is harder to recognise than adults', so test this with real children early.

Code: `startListening` in `public/js/main.js`, and `public/js/ai-worker.js`

### 5. The brain

Each question goes through these steps in order, and the first match answers:

1. **Safety rules** catch worrying, private or grown-up topics.
2. **Maths code** does the sums, because small AI models often get them wrong.
3. **Quiz** gives a hint before revealing an answer.
4. **AI brain (Qwen)**, if switched on, answers everything else. Its instructions are in `systemPrompt`: short sentences, simple words, never ask for private details. Without it, a few built-in facts are used.

AI replies are checked again before they are spoken. The reply is also spoken sentence by sentence, so the child is not left waiting for the whole answer.

Code: `public/js/tutor.js`

## How fast is it?

Measured on the PC this was built on (AMD integrated graphics, 16 GB memory):

| Step | Time |
|---|---|
| Understanding a short spoken question | about 2 seconds |
| Making one sentence in the natural voice | about 3 to 6 seconds |
| Starting to speak an AI brain answer | about 12 seconds |

A computer with a proper graphics card should be much quicker. The panel has a button for the computer's own voice, which skips the natural voice's wait. For a real product, run the brain and voice on a server with a graphics card.

## Change the character

1. Find a VRM model. [Open Source Avatars](https://opensourceavatars.com) has hundreds that are CC0. [VRoid Studio](https://vroid.com/en/studio) is a free tool for making your own anime-style person.
2. Check three things: the **licence** allows commercial use, it **has mouth blend shapes**, and the **mouth is visible** and moves clearly. We rejected a fox, a bee and a bear on that last point.
3. Put the file in `public/models` and add a line to `CHARACTERS` in `mascot.js`.
4. Add a matching button in `index.html`, then tune the mouth table.

For a mascot nobody else has, make or commission one in Blender. Ask for a **VRM or GLB file, a humanoid rig, and mouth shapes aa, ee, ih, oh, ou plus blink and happy**.

## Before real children use it

This is a demo, not a finished children's product. Still needed:

- **Better safety.** The word list is only a starting point. Use a proper moderation model, and have people try to break it.
- **A better brain.** The 0.8B model is small and will state wrong facts. For launch, use a larger model on a server, and check its terms allow children: the Gemini API's do not.
- **Privacy and consent.** Children's voices are personal data under laws such as COPPA in the US. Get legal advice, and add a parent area.
- **Device testing.** The AI brain needs WebGPU and plenty of memory, so older phones and tablets will struggle.

## Put it online

The `public` folder is an ordinary static website, so free hosts such as GitHub Pages, Netlify or Cloudflare Pages can serve it. The address must start with `https`, or browsers will block the microphone. If the host allows custom headers, copy the two `Cross-Origin` headers from `server.mjs`, which make the AI faster.
