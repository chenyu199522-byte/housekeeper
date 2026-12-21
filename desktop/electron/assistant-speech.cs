using System;
using System.Globalization;
using System.IO;
using System.Speech.Recognition;
using System.Speech.Synthesis;
using System.Text;
using System.Threading;

// Local Windows desktop dictation. No network recognizer, audio file or user-supplied command.
internal static class AssistantSpeech {
    private static int Check() {
        bool available = false;
        // A language tag in the registry doesn't guarantee a usable dictation grammar.
        foreach (string locale in new [] { "zh-CN", "en-US" }) {
            try {
                using (var engine = new SpeechRecognitionEngine(CultureInfo.GetCultureInfo(locale))) {
                    engine.LoadGrammar(new DictationGrammar());
                    Console.WriteLine(locale);
                    available = true;
                }
            } catch { }
        }
        return available ? 0 : 4;
    }

    // A fixed, in-memory diagnostic for isolated QA. No microphone, speaker or files.
    private static void SyntheticInput(MemoryStream sample) {
        using (var speaker = new SpeechSynthesizer()) {
            speaker.SelectVoiceByHints(VoiceGender.NotSet, VoiceAge.NotSet, 0, CultureInfo.GetCultureInfo("zh-CN"));
            speaker.SetOutputToWaveStream(sample);
            speaker.Speak("今天的天气怎么样");
            speaker.SetOutputToNull();
        }
        sample.Position = 0;
    }

    private static int Main(string[] args) {
        try {
            if (args.Length == 1 && args[0] == "--check") return Check();
            bool test = args.Length == 1 && args[0] == "--self-test";
            string language = "zh-CN";
            if (!test) {
                if (args.Length != 0 || !Console.IsInputRedirected) return 2;
                string command = Console.ReadLine();
                if (command == "listen en-US") language = "en-US";
                else if (command != "listen zh-CN") return 2;
            }
            using (var sample = new MemoryStream())
            using (var engine = new SpeechRecognitionEngine(CultureInfo.GetCultureInfo(language))) {
                engine.LoadGrammar(new DictationGrammar());
                engine.InitialSilenceTimeout = TimeSpan.FromSeconds(6);
                engine.BabbleTimeout = TimeSpan.FromSeconds(6);
                engine.EndSilenceTimeout = TimeSpan.FromMilliseconds(900);
                engine.EndSilenceTimeoutAmbiguous = TimeSpan.FromMilliseconds(1300);
                using (var done = new ManualResetEvent(false)) {
                    string text = null;
                    engine.RecognizeCompleted += (sender, e) => {
                        if (!e.Cancelled && e.Error == null && e.Result != null) text = e.Result.Text;
                        done.Set();
                    };
                    if (test) {
                        SyntheticInput(sample);
                        engine.SetInputToWaveStream(sample);
                    } else engine.SetInputToDefaultAudioDevice();
                    engine.RecognizeAsync(RecognizeMode.Single);
                    if (!test) {
                        Console.Error.WriteLine("READY");
                        var control = new Thread(() => {
                            try {
                                // Stop keeps any recognized text. Disconnects discard the request.
                                if (Console.ReadLine() == "stop") engine.RecognizeAsyncStop();
                                else engine.RecognizeAsyncCancel();
                            } catch { }
                        });
                        control.IsBackground = true;
                        control.Start();
                    }
                    if (!done.WaitOne(15000)) {
                        engine.RecognizeAsyncCancel();
                        done.WaitOne(500);
                        return 3;
                    }
                    if (String.IsNullOrWhiteSpace(text)) return 3;
                    var bytes = Encoding.UTF8.GetBytes(text);
                    using (Stream stream = Console.OpenStandardOutput()) stream.Write(bytes, 0, bytes.Length);
                }
            }
            return 0;
        } catch { return 4; }
    }
}
