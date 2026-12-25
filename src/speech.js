// Natural voices, from Google Cloud Text-to-Speech (Chirp 3 HD). It only works when GOOGLE_TTS_KEY is set. Without it,
// or when anything goes wrong, games use the voice of the device.
//
// Google charges after a free amount each month, so there is a limit for each day over all users.
const LIMIT = Number(process.env.SPEECH_LETTERS_PER_DAY ?? 30000); // about 900,000 a month
const MAX_SOUNDS = 300;

const sounds = new Map(); // promises, so two requests for the same words make one sound
let day = '';
let used = 0;

export const hasSpeech = () => !!process.env.GOOGLE_TTS_KEY;

/** Resolves to an MP3 in base64, or to '' when there is none. The language is such as "en-US". */
export function makeSpeech(text, lang, speaker = 'Kore') {
  if (!hasSpeech() || !text) return Promise.resolve('');
  const key = `${speaker} ${lang} ${text}`;
  if (sounds.has(key)) return sounds.get(key);
  const today = new Date().toISOString().slice(0, 10);
  if (day !== today) [day, used] = [today, 0];
  if (used + text.length > LIMIT) return Promise.resolve('');
  used += text.length;
  const sound = request(text, lang, speaker).catch((error) => {
    console.error('Speech failed:', error.message);
    sounds.delete(key);
    return '';
  });
  if (sounds.size >= MAX_SOUNDS) sounds.delete(sounds.keys().next().value);
  sounds.set(key, sound);
  return sound;
}

async function request(text, lang, speaker) {
  const response = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GOOGLE_TTS_KEY },
    body: JSON.stringify({ input: { text }, voice: { languageCode: lang, name: `${lang}-Chirp3-HD-${speaker}` }, audioConfig: { audioEncoding: 'MP3' } }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Google answered ${response.status}`);
  return (await response.json()).audioContent ?? '';
}
