// Voice for games. The microphone stays open: it hears the user with the browser's speech recognition, starts again
// whenever the browser stops, and goes deaf while the game itself speaks. It speaks with sound from the server when
// there is some, and else with the best voice on the device. Many embedded pages have no microphone, so a game must
// also work without it.
Arcade.voice = (() => {
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const speech = window.speechSynthesis;
  const START_TIME = 15000; // some apps never answer when the microphone is blocked
  const android = /android/i.test(navigator.userAgent);
  const LATIN = 'en-US';
  const SCRIPTS = [[/[\u0590-\u05ff]/, 'he-IL'], [/[\u0600-\u06ff]/, 'ar-XA'], [/[\u0400-\u04ff]/, 'ru-RU'], [/[\u0370-\u03ff]/, 'el-GR'],
    [/[\u3040-\u30ff]/, 'ja-JP'], [/[\uac00-\ud7af]/, 'ko-KR'], [/[\u4e00-\u9fff]/, 'cmn-CN'], [/[\u0900-\u097f]/, 'hi-IN'], [/[\u0e00-\u0e7f]/, 'th-TH']];

  /** The language to read a text in, from its letters. Latin letters follow the browser, if its language uses them. */
  function languageOf(text) {
    const script = SCRIPTS.find(([letters]) => letters.test(text));
    if (script) return script[1];
    const own = navigator.language || LATIN;
    return !/^[a-z]{2}-[A-Z]{2}$/.test(own) || /^(he|iw|ar|fa|ur|ru|uk|bg|el|ja|ko|zh|hi|th)-/.test(own) ? LATIN : own;
  }

  /** Devices list many voices, and the first is often the worst. Natural ones say so in their name. */
  function bestVoice(lang) {
    const base = lang.replace('cmn', 'zh').slice(0, 2);
    const points = ({ name, lang: own, default: usual }) =>
      (/natural|neural/i.test(name) ? 60 : 0) + (/premium/i.test(name) ? 55 : 0) + (/enhanced/i.test(name) ? 45 : 0) +
      (/siri/i.test(name) ? 40 : 0) + (/google|online/i.test(name) ? 30 : 0) + (/samantha|ava|allison|daniel|karen|serena|carmit/i.test(name) ? 10 : 0) +
      (own.replace('_', '-').toLowerCase() === lang.toLowerCase() ? 8 : 0) + (usual ? 2 : 0) -
      (/espeak|compact|eloquence|\b(albert|bad news|bahh|bells|boing|bubbles|cellos|eddy|flo|fred|good news|grandma|grandpa|jester|junior|organ|ralph|reed|rocko|sandy|shelley|superstar|trinoids|whisper|wobble|zarvox)\b/i.test(name) ? 80 : 0);
    return (speech?.getVoices?.() ?? []).filter((voice) => voice.lang.toLowerCase().startsWith(base) || (base === 'he' && voice.lang.startsWith('iw')))
      .sort((a, b) => points(b) - points(a))[0];
  }
  speech?.getVoices?.(); // browsers load the list after the first request

  // ---- Speaking -----------------------------------------------------------
  let sound = null; // the audio context, made in a tap
  let queue = Promise.resolve();
  let round = 0; // goes up when speaking is interrupted
  let waiting = 0;
  let stopNow = null;

  function speakOnDevice(text, lang) {
    return new Promise((resolve) => {
      if (!speech) return resolve();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang.replace('cmn', 'zh');
      utterance.voice = bestVoice(lang) ?? null;
      // Some browsers forget to say that they are done.
      const timer = setTimeout(done, 4000 + text.length * 120);
      function done() {
        clearTimeout(timer);
        resolve();
      }
      stopNow = () => { speech.cancel(); done(); };
      utterance.onend = utterance.onerror = done;
      speech.speak(utterance);
    });
  }

  async function playSound(base64) {
    const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
    const buffer = await sound.decodeAudioData(bytes.buffer);
    await new Promise((resolve) => {
      const source = sound.createBufferSource();
      source.buffer = buffer;
      source.connect(sound.destination);
      const timer = setTimeout(resolve, buffer.duration * 1000 + 1000);
      source.onended = () => { clearTimeout(timer); resolve(); };
      stopNow = () => { source.stop(); resolve(); };
      source.start();
    });
  }

  // ---- Hearing ------------------------------------------------------------
  let ear = null; // { recognition, handlers } while the microphone should be open
  let restart = 0;
  const deaf = () => waiting > 0 || document.hidden;

  function listen() {
    clearTimeout(restart);
    if (!ear || ear.recognition || deaf()) return;
    const mine = ear;
    const recognition = new Recognition();
    const started = Date.now();
    let blocked = false;
    mine.recognition = recognition;
    const timer = setTimeout(() => { blocked = true; recognition.abort(); finish(); }, START_TIME);
    // On Android, continuous listening repeats itself, so there it hears one sentence at a time.
    Object.assign(recognition, { lang: mine.lang, continuous: !android, interimResults: true, maxAlternatives: 5 });
    recognition.onstart = () => { clearTimeout(timer); mine.onOpen?.(); };
    recognition.onresult = ({ results, resultIndex = 0 }) => {
      if (ear !== mine || deaf()) return;
      for (let i = resultIndex; i < results.length; i++) {
        const heard = [...results[i]].map(({ transcript }) => transcript.trim()).filter(Boolean);
        if (!heard.length) continue;
        mine.failures = 0;
        if (results[i].isFinal) mine.onHeard(heard);
        else mine.onWords?.(heard[0]);
      }
    };
    recognition.onerror = ({ error }) => {
      if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(error)) blocked = true;
      else if (error === 'network' && ++mine.failures >= 3) blocked = true;
    };
    recognition.onend = finish;
    function finish() {
      clearTimeout(timer);
      if (mine.recognition !== recognition) return;
      mine.recognition = null;
      if (ear !== mine) return;
      if (blocked) {
        ear = null;
        mine.onBlocked();
      } else restart = setTimeout(listen, Date.now() - started < 1000 ? 1200 : 150);
    }
    try {
      recognition.start();
    } catch {
      blocked = true;
      finish();
    }
  }

  function hush() {
    const recognition = ear?.recognition;
    if (!recognition) return;
    ear.recognition = null;
    recognition.abort();
  }

  document.addEventListener('visibilitychange', () => (document.hidden ? hush() : listen()));

  const voice = {
    /** Whether the game reads things aloud. */
    on: false,
    get speaking() { return waiting > 0; },
    get listening() { return !!ear; },
    /** Called when speaking starts or ends. */
    onSpeaking: null,
    languageOf,

    /** Turns reading on. Call it from a tap: phones only speak after one. */
    enable() {
      voice.on = true;
      const Context = window.AudioContext ?? window.webkitAudioContext;
      if (!sound && Context) sound = new Context();
      sound?.resume?.().catch(() => {});
      if (speech && !speech.speaking) speech.speak(new SpeechSynthesisUtterance(''));
    },

    disable() {
      voice.on = false;
      voice.interrupt();
    },

    /** Reads a text aloud after what is already being read. getSound may resolve to an MP3 in base64, or to nothing. */
    say(text, { lang = languageOf(text), getSound } = {}) {
      if (!voice.on || !text) return;
      const mine = round;
      const loading = sound && getSound ? getSound(lang).catch(() => '') : '';
      waiting++;
      if (waiting === 1) voice.onSpeaking?.(true);
      hush();
      queue = queue.then(async () => {
        const base64 = await loading;
        if (mine === round && base64) {
          const played = await playSound(base64).then(() => true, () => false);
          if (played) return;
        }
        if (mine === round) await speakOnDevice(text, lang);
      }).catch(() => {}).then(() => {
        waiting--;
        stopNow = null;
        if (waiting) return;
        voice.onSpeaking?.(false);
        clearTimeout(restart);
        restart = setTimeout(listen, 250); // after the echo in the room
      });
    },

    /** Stops what is being read. */
    interrupt() {
      round++;
      stopNow?.();
    },

    /** Opens the microphone and keeps it open. onHeard gets what may have been said, best guess first. */
    open({ lang = LATIN, ...handlers }) {
      voice.close();
      if (!Recognition) return handlers.onBlocked();
      ear = { lang, failures: 0, recognition: null, ...handlers };
      listen();
    },

    close() {
      clearTimeout(restart);
      hush();
      ear = null;
    },
  };
  return voice;
})();
