# Squishyy: a talking cartoon tutor in React Three Fiber

## Run it

You need [Node.js](https://nodejs.org) and Chrome or Edge.

```
npm install
npm run dev
```

Open http://localhost:5173. The first visit downloads the voice (about 22 MB) and ears (about 44 MB). The optional AI brain is about 255 MB. The browser keeps them for next time, separately for each web address. The percentage on the start button covers Squishyy's 3D model and everything his voice needs, so the first visit to a new address takes longer. He never uses the computer's own voice.

## How it works

```
Child speaks -> EARS -> BRAIN -> VOICE -> LIP SYNC -> 3D SQUIRREL
               Whisper  rules    Kitten   timed       blend shapes
                        + LFM             mouth sounds
```

| File | Job |
|---|---|
| `src/components/Scene.jsx` | The R3F canvas: camera, lights, classroom |
| `src/components/Avatar.jsx` | Loads the squirrel and moves its face and body every frame |
| `src/lib/face.js` | Shared object: the voice writes the current mouth sound, the avatar reads it |
| `src/lib/session.js` | Runs the conversation and tells React what to show |
| `src/lib/voice.js` | Plays each sentence and moves the mouth with it |
| `src/lib/voice-worker.js` | Text to speech: Kitten TTS 2 Nano, running in the background |
| `src/lib/lipsync.js` | Finds each speech sound in the audio and works out the mouth shape |
| `src/lib/mouth.js` | The mouth shape for each sound, measured from a real person |
| `tools/` | Measures a real mouth from videos and writes `mouth.js` |
| `src/lib/ai-worker.js` | Whisper Tiny and LFM2.5 350M, in the background so the animation stays smooth |
| `src/lib/tutor.js` | Safety rules, sums, quiz, facts and the AI's instructions |
| `src/components/Controls.jsx`, `HowItWorks.jsx` | Buttons, microphone and the explanation panel |

## The ideas, explained

**React Three Fiber (R3F)** lets you write a Three.js 3D scene as React components, such as `<mesh>` and `<directionalLight>`. **Drei** is its box of ready-made helpers. We use its model loader and rounded boxes.

**`useFrame`** runs a function on every frame, about 60 times a second. All movement happens there. The mouth values are kept in a plain object (`face.js`) instead of React state, because re-rendering React that often would be slow.

**Blend shapes** (morph targets) are saved versions of the face, each with a slider from 0 to 1. In Three.js:

```js
const index = mesh.morphTargetDictionary['viseme_aa'];
mesh.morphTargetInfluences[index] = 0.7; // open the mouth 70% of the way to "aa"
```

The skin, teeth, tongue and eyelashes are separate meshes, so each shape has to be set on all of them.

**Visemes** are the mouth positions for sounds. This model has 14 of them, such as `viseme_aa` and `viseme_PP`. `lipsync.js` chooses between them in three steps:

1. **Align.** The voice says which sounds it spoke and roughly when. To be exact, we also listen to the finished audio (loud = vowel, hissing = "s" or "sh", quiet = "p" or "t") and move each sound to where it really is.
2. **Choose shapes.** Each speech sound gets a mouth shape. Gliding vowels get two: "my" opens wide, then narrows.
3. **Blend.** Real lips prepare for the next sound early, so neighbouring shapes overlap. Lips always close for "m", "b" and "p".

The mouth also waits for the speakers' own delay, which matters with Bluetooth headphones. If a sentence's sound cannot be made, he mouths it silently, guessing the shapes from the spelling.

**From a real mouth to a cartoon one.** The squirrel has its own, simpler shapes: `A`, `E`, `I`, `O` and `U` open the mouth. We added `round` ("oo"), `wide` ("ee"), `bite` (teeth on the lip, "f") and `press` (lips squeezed shut, "m"). `MOUTH` in `Avatar.jsx` turns each measured mouth sound into those and makes it bigger, because cartoon mouths move more. He also has a small tongue, made in `Avatar.jsx`, for "th", "l" and "n". It has its own timing in `lipsync.js`, because a tongue moves separately from the lips. Other shapes give it a smile, blinks and moving eyebrows.

**The skeleton** moves the body. `Poser` in `Avatar.jsx` lowers the arms from the model's stiff default pose, then adds breathing, nodding, hand gestures, a wave and a wagging tail.

## Learning from a real mouth

The mouth shapes come from 20 phone videos of a real person speaking, one sentence each (`tools/sentences.js`). To repeat it:

1. Put the videos, in order, in `recordings/`. Git ignores this folder, so the videos stay private.
2. Run `npx vite --config tools/vite.config.js` and open `http://localhost:5180/tools/measure.html`. In the browser console, run `await measure('NAME.mp4', 'turbo')` for each video. This tracks the face in every frame, on your computer.
3. With `npm run dev` also running, open `http://localhost:5173/tools/speech.html` and run `await human([...names])` and `await maya()`. The app's voice says the same sentences, which shows when each sound happens in yours.
4. Run `node tools/make-mouth.mjs` to learn the shapes, and `node tools/check-maya.mjs` to check that the lips still close. These tools measure with the first, human model (`tools/maya.glb`).

The scores are for sentences left out of the learning. Phones can save sound late: ours was 50 ms late (`PHONE_DELAY` in `tools/fit.mjs`), so check that for a different phone.

## The model

`public/models/squirrel.glb` is "Mr Squirrel" from the 100Avatars series by Polygonal Mind, listed in [Open Source Avatars](https://github.com/ToxSam/open-source-avatars). Its licence is **CC0** (public domain), so commercial use is allowed. `tools/make-mascot.mjs` adds the extra lip shapes and separate eyebrow shapes, then the second command compresses it from 7 MB to 0.2 MB:

```
node tools/make-mascot.mjs MrSquirrel.vrm raw.glb
npx @gltf-transform/cli optimize raw.glb public/models/squirrel.glb --compress meshopt --texture-compress webp --texture-size 1024 --simplify false --join false --flatten false --palette false --instance false
```

### Use a different character

Put a GLB in `public/models`, change `MODEL` in `Avatar.jsx`, and match its blend shape names in `MOUTH` and `EXPRESSIONS`. It needs:

- blend shapes for A, E, I, O, U and blinking, with lips that close when all are off
- Mixamo-style bone names: `Head`, `Neck`, `Spine1`, `LeftArm`, `LeftForeArm`

## Things to adjust

| To change | Edit |
|---|---|
| Mouth shape for each sound | `CLARITY` in `tools/make-mouth.mjs` changes them all (higher = bigger movements); then run it again. For one sound, edit `mouth.js` |
| Mouth moves too early or late | `SCREEN_DELAY` in `voice.js` (higher = earlier) |
| How far the cartoon mouth opens | `MOUTH` in `Avatar.jsx` |
| Mouth strength for silent sentences and test buttons | `STRENGTH` in `Avatar.jsx` |
| Smile and other expressions | `EXPRESSIONS` in `Avatar.jsx` |
| Lighting | The four lights in `Scene.jsx` |
| Camera distance | `Framing` in `Scene.jsx` |
| Speed and pitch of the voice | `SPEED` and `PITCH` in `voice.js` (higher `PITCH` = more like a cartoon) |
| Which voice | `VOICE` in `voice.js`: `serena` (bright) or `grace` (calm). Other [Kitten voices](https://huggingface.co/KittenML/kitten-tts-2-nano) need their file added to `public/voice` |
| His name | `NAME` in `session.js`, and the title in `index.html` |
| How long he stretches his name ("squiiiishyyy") | `HOLD` in `voice-worker.js` (higher = longer) |

## Licences of the AI models

Kitten TTS 2 and Whisper are Apache 2.0. LFM2.5 is free to use unless your company earns 10 million US dollars or more a year; check [its licence](https://huggingface.co/LiquidAI/LFM2.5-350M/blob/main/LICENSE) before a commercial launch.

## Before real children use it

This is a demo. The safety filter is a basic word list, and the small AI brain states wrong facts. A real product needs proper moderation, a larger model on a server whose terms allow children, and legal advice on children's voice data.
