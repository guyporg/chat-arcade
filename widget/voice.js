// Voice for games: hears the user with the browser's speech recognition and reads text aloud with the device's own voice.
// Both are optional. Many embedded pages have no microphone, so a game must also work without it.
Arcade.voice = (() => {
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const speech = window.speechSynthesis;
  const START_TIME = 15000; // some apps never answer when the microphone is blocked
  let current = null;

  const LATIN = 'en-US';
  const SCRIPTS = [[/[\u0590-\u05ff]/, 'he-IL'], [/[\u0600-\u06ff]/, 'ar'], [/[\u0400-\u04ff]/, 'ru-RU'], [/[\u0370-\u03ff]/, 'el-GR'],
    [/[\u3040-\u30ff]/, 'ja-JP'], [/[\uac00-\ud7af]/, 'ko-KR'], [/[\u4e00-\u9fff]/, 'zh-CN'], [/[\u0900-\u097f]/, 'hi-IN'], [/[\u0e00-\u0e7f]/, 'th-TH']];

  /** The language to read a text in, from its letters. Latin letters follow the browser, if its language uses them. */
  function languageOf(text) {
    const script = SCRIPTS.find(([letters]) => letters.test(text));
    if (script) return script[1];
    const own = navigator.language || LATIN;
    return /^(he|iw|ar|fa|ur|ru|uk|bg|el|ja|ko|zh|hi|th)\b/.test(own) ? LATIN : own;
  }

  const voice = {
    /** Whether the game reads things aloud. */
    on: false,

    /** Turns reading on. Call it from a tap: phones only speak after one. */
    enable() {
      voice.on = true;
      if (speech && !speech.speaking) speech.speak(new SpeechSynthesisUtterance(''));
    },

    disable() {
      voice.on = false;
      speech?.cancel();
    },

    /** Reads texts aloud, one after the other. A part is a text or { text, lang }. */
    say(...parts) {
      if (!voice.on || !speech) return;
      speech.cancel();
      for (const part of parts) {
        const { text, lang } = typeof part === 'string' ? { text: part } : part;
        if (!text) continue;
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = lang ?? languageOf(text);
        speech.speak(utterance);
      }
    },

    /** Listens once. Resolves to what may have been said, best guess first, or to an empty list after silence.
        Rejects when this page cannot use the microphone. */
    listen({ lang = LATIN, onWords } = {}) {
      if (!Recognition) return Promise.reject(new Error('No speech recognition'));
      speech?.cancel(); // so it does not hear itself
      return new Promise((resolve, reject) => {
        const recognition = new Recognition();
        let heard = [];
        let failure = null;
        const finish = () => {
          clearTimeout(timer);
          if (current !== recognition) return;
          current = null;
          if (failure) reject(failure);
          else resolve(heard);
        };
        const timer = setTimeout(() => {
          failure = new Error('No answer');
          recognition.abort();
          finish();
        }, START_TIME);
        Object.assign(recognition, { lang, interimResults: true, maxAlternatives: 5 });
        recognition.onstart = () => clearTimeout(timer);
        recognition.onresult = ({ results }) => {
          const result = results[results.length - 1];
          heard = [...result].map(({ transcript }) => transcript.trim()).filter(Boolean);
          if (heard.length) onWords?.(heard[0]);
        };
        recognition.onerror = ({ error }) => {
          if (error !== 'no-speech' && error !== 'aborted') failure = new Error(error);
        };
        recognition.onend = finish;
        current = recognition;
        try {
          recognition.start();
        } catch (error) {
          failure = error;
          finish();
        }
      });
    },

    /** Ends listening now, and keeps what was heard. */
    stop: () => current?.stop(),
  };
  return voice;
})();
