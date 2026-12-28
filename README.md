# Maya: a talking human tutor in React Three Fiber

## Run it

You need [Node.js](https://nodejs.org) and Chrome or Edge.

```
npm install
npm run dev
```

Open http://localhost:5173. The first visit downloads the voice (about 90 MB) and ears (about 77 MB). The browser keeps them for next time.

## How it works

```
Child speaks -> EARS -> BRAIN -> VOICE -> LIP SYNC -> HUMAN MODEL
               Whisper  rules    Kokoro   timed       blend shapes
                        + Qwen            mouth sounds
```

| File | Job |
|---|---|
| `src/components/Scene.jsx` | The R3F canvas: camera, lights, classroom |
| `src/components/Avatar.jsx` | Loads the human and moves her face and body every frame |
| `src/lib/makeover.js` | Her colours: skin, blush, lips, brows, eyes and hair |
| `src/lib/face.js` | Shared object: the voice writes the current mouth sound, the avatar reads it |
| `src/lib/session.js` | Runs the conversation and tells React what to show |
| `src/lib/voice.js` | Text to speech |
| `src/lib/lipsync.js` | Finds each speech sound in the audio and works out the mouth shape |
| `src/lib/ai-worker.js` | Whisper and Qwen, in the background so the animation stays smooth |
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

1. **Align.** Kokoro says which sounds it spoke and roughly when, but its times run 30 to 135 ms late. So we listen to the finished audio (loud = vowel, hissing = "s" or "sh", quiet = "p" or "t") and move each sound to where it really is.
2. **Choose shapes.** Each speech sound gets a mouth shape. Gliding vowels get two: "my" opens wide, then narrows.
3. **Blend.** Real lips prepare for the next sound early, so neighbouring shapes overlap. Lips always close for "m", "b" and "p".

The mouth also waits for the speakers' own delay, which matters with Bluetooth headphones. The backup computer voice gives no sound data, so its lip sync is only a guess from spelling.

**ARKit shapes** are another standard set, such as `mouthSmileLeft`, `eyeBlinkRight` and `browInnerUp`. They give Maya her smile, blinks, eye movement and listening or thinking faces.

**The skeleton** moves her body. `Poser` in `Avatar.jsx` lowers the arms from the model's stiff default pose, then adds breathing, nodding, hand gestures and a wave.

## The model

`public/models/maya.glb` is the `mpfb.glb` sample from [TalkingHead](https://github.com/met4citizen/TalkingHead), made with Blender and MPFB. Its licence is **CC0** (public domain), so commercial use is allowed. It was compressed from 37 MB to 3.6 MB with:

```
npx @gltf-transform/cli optimize mpfb.glb maya.glb --compress meshopt --texture-compress webp --texture-size 2048 --simplify false --join false --flatten false --palette false --instance false
```

### Use a different human

Put a GLB in `public/models` and change `MODEL` in `Avatar.jsx`. It works without other code changes if the model has:

- blend shapes named `viseme_aa`, `viseme_PP` and so on (often called "Oculus visemes")
- ARKit blend shapes, for expressions and blinking
- Mixamo-style bone names: `Head`, `Neck`, `Spine1`, `LeftArm`, `LeftForeArm`, `LeftHand`

To design your own person for free, use [Blender](https://www.blender.org) with the [MPFB](https://static.makehumancommunity.org/mpfb.html) add-on. You can choose age, face, hair and clothes. TalkingHead has [instructions](https://github.com/met4citizen/TalkingHead/blob/main/blender/MPFB/MPFB.md) for adding the blend shapes.

## Things to adjust

| To change | Edit |
|---|---|
| Mouth shape for each sound | `MOUTH` in `lipsync.js` (0 to 1; higher opens wider) |
| Mouth moves too early or late | `SCREEN_DELAY` in `voice.js` (higher = earlier) |
| Mouth strength for the backup voice and test buttons | `STRENGTH` in `Avatar.jsx` |
| Smile and other expressions | `EXPRESSIONS` in `Avatar.jsx` |
| Skin, blush, lip, brow and hair colours | `makeover.js` |
| Lighting | The four lights in `Scene.jsx` |
| Camera distance | `Framing` in `Scene.jsx` |
| Speed and pitch of the voice | `SPEED` and `PITCH` in `voice.js` |
| Which voice | `af_heart` in `voice.js` (others include `af_bella`, `bf_emma`, `am_puck`) |
| Her name | `NAME` in `session.js`, and the title in `index.html` |

## Before real children use it

This is a demo. The safety filter is a basic word list, and the small AI brain states wrong facts. A real product needs proper moderation, a larger model on a server whose terms allow children, and legal advice on children's voice data.
