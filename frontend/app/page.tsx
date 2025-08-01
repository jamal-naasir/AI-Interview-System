"use client";

import { useEffect, useRef, useState } from "react";

// Helper function to get emoji for emotion
const getEmoji = (emotion: string | null) => {
  if (!emotion) return '😐';
  const emojiMap: Record<string, string> = {
    calm: '😌',
    neutral: '😐',
    nervous: '😬',
    excited: '😃',
    happy: '😊',
    sad: '😔',
    angry: '😠',
    surprised: '😲'
  };
  return emojiMap[emotion.toLowerCase()] || '😐';
};

// Helper to format emotion text
const formatEmotion = (emotion: string | null) => {
  if (!emotion) return 'Neutral';
  return emotion.charAt(0).toUpperCase() + emotion.slice(1);
};

// Helper to get color based on emotion
const getEmotionColor = (emotion: string | null) => {
  if (!emotion) return 'bg-gray-400';
  const colorMap: Record<string, string> = {
    calm: 'bg-blue-400',
    neutral: 'bg-gray-400',
    nervous: 'bg-yellow-400',
    excited: 'bg-pink-400',
    happy: 'bg-green-400',
    sad: 'bg-indigo-400',
    angry: 'bg-red-400',
    surprised: 'bg-purple-400'
  };
  return colorMap[emotion.toLowerCase()] || 'bg-gray-400';
};

type GazeCounts = {
  center: number;
  left: number;
  right: number;
  total: number;
};

type GazeDirection = 'center' | 'left' | 'right';

export default function Home() {
  const [resumeText, setResumeText] = useState<string | null>(null);
  const [generatedQuestions, setGeneratedQuestions] = useState<string[]>([]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [loadingStatus, setLoadingStatus] = useState<string | null>(null);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState<number | null>(null);
  const [countdown, setCountdown] = useState<number>(30);
  const [isAnswering, setIsAnswering] = useState<boolean>(false);
  const [gazeCounts, setGazeCounts] = useState<GazeCounts>({
    center: 0,
    left: 0,
    right: 0,
    total: 0,
  });
  const [interviewStatus, setInterviewStatus] = useState<"idle" | "preparing" | "recording" | "done">("idle");

  const [interviewResults, setInterviewResults] = useState<{
    eyeContactPercent: number | null;
    emotion: string | null;
    pitchScore: number | null;
    avgPitch: number | null;
  }>({
    eyeContactPercent: null,
    emotion: null,
    pitchScore: null,
    avgPitch: null,
  });

  type GazeDirection = "center" | "left" | "right";

  const updateGaze = (direction: GazeDirection) => {
    setGazeCounts((prev) => ({
      ...prev,
      [direction]: prev[direction] + 1,
      total: prev.total + 1,
    }));
  };

  useEffect(() => {
    navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      .then((stream) => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play();
        }
      })
      .catch((err) => {
        console.error("Camera error:", err);
        alert("Please allow camera and microphone access.");
      });
  }, []);

  useEffect(() => {
    if (!isAnswering || countdown <= 0) return;

    const timer = setInterval(() => {
      setCountdown((prev) => prev - 1);
    }, 1000);

    if (countdown === 1) {
      // Auto move to next question after 1 second left
      setTimeout(() => {
        setCurrentQuestionIndex((prev) => (prev !== null ? prev + 1 : null));
        setIsAnswering(false);
        setCountdown(30);
      }, 1000);
    }

    return () => clearInterval(timer);
  }, [isAnswering, countdown]);


  // Track the last update time to calculate time deltas
  const lastUpdateRef = useRef<number>(Date.now());
  const activeGazeRef = useRef<GazeDirection | null>(null);
  const gazeDurationsRef = useRef<GazeCounts>({
    center: 0,
    left: 0,
    right: 0,
    total: 0
  });

  const updateGazeDuration = (currentGaze: GazeDirection | null) => {
    const now = Date.now();
    const delta = now - lastUpdateRef.current;
    lastUpdateRef.current = now;

    // Update duration for the active gaze direction
    if (activeGazeRef.current) {
      gazeDurationsRef.current[activeGazeRef.current] += delta;
      gazeDurationsRef.current.total += delta;
    }

    activeGazeRef.current = currentGaze;
  };

  const captureGaze = async (updateGaze: (dir: GazeDirection) => void) => {
    if (!videoRef.current) {
      console.log('Video ref not available');
      return;
    }

    try {
      const canvas = document.createElement("canvas");
      canvas.width = videoRef.current.videoWidth;
      canvas.height = videoRef.current.videoHeight;
      const ctx = canvas.getContext("2d");

      if (!ctx) {
        console.error('Could not get canvas context');
        return;
      }

      // Draw current video frame to canvas
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);

      // Convert canvas to blob
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.8)
      );

      if (!blob) {
        console.error('Failed to create blob from canvas');
        return;
      }

      const formData = new FormData();
      formData.append("file", blob, `gaze_${Date.now()}.jpg`);

      const response = await fetch("http://localhost:8000/analyze-gaze", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      console.log('Gaze analysis response:', data);

      if (data.eye_contact) {
        // Update the gaze direction tracking
        updateGazeDuration(data.eye_contact);

        // Update the counts based on time durations
        setGazeCounts({
          center: Math.round(gazeDurationsRef.current.center / 1000), // Convert ms to seconds
          left: Math.round(gazeDurationsRef.current.left / 1000),
          right: Math.round(gazeDurationsRef.current.right / 1000),
          total: Math.round(gazeDurationsRef.current.total / 1000)
        });

        // Call the updateGaze callback with the direction
        updateGaze(data.eye_contact);
      } else {
        console.log('No valid eye contact data received:', data);
        updateGazeDuration(null);
      }
    } catch (error) {
      console.error('Error in captureGaze:', error);
      updateGazeDuration(null);
    }
  };

  const showInterviewSummary = (audioData: any) => {
    // Get the latest durations from the ref (in milliseconds)
    const centerMs = gazeDurationsRef.current.center;
    const leftMs = gazeDurationsRef.current.left;
    const rightMs = gazeDurationsRef.current.right;
    const totalMs = centerMs + leftMs + rightMs;

    // Calculate percentage (ensure we don't divide by zero)
    const centerPct = totalMs > 0 ? Math.round((centerMs / totalMs) * 100) : 0;

    // Log detailed debug information
    console.log('Final gaze durations (ms):', {
      center: centerMs,
      left: leftMs,
      right: rightMs,
      total: totalMs,
      calculatedPercentage: centerPct,
      gazeCounts: {
        center: gazeCounts.center,
        left: gazeCounts.left,
        right: gazeCounts.right,
        total: gazeCounts.total
      }
    });

    const results = {
      eyeContactPercent: centerPct,
      emotion: audioData?.emotion || 'neutral',
      pitchScore: audioData?.pitch_score || 0,
      avgPitch: Math.round(audioData?.pitch_mean || 0)
    };

    console.log('Final interview results:', results);
    setInterviewResults(results);
  };
  const generateQuestionsWithStatus = async (): Promise<string[]> => {
    let isDone = false;
    const timer = setInterval(() => {
      setLoadingStatus((prev) => {
        if (prev === "analyzing") return "almost_done";
        if (prev === "almost_done") return "generating";
        return prev;
      });
    }, 30000); // every 30s update status

    setLoadingStatus("analyzing");

    const questions = await generateQuestions();

    isDone = true;
    clearInterval(timer);
    setLoadingStatus(null); // Clear when done

    // 🔁 Reset question index and status when new questions are generated
    setCurrentQuestionIndex(null);
    setInterviewStatus("idle");
    setInterviewResults({
      eyeContactPercent: null,
      emotion: null,
      pitchScore: null,
      avgPitch: null,
    });
    setGazeCounts({ center: 0, left: 0, right: 0, total: 0 });

    return questions;
  };


  const handleStartInterview = async () => {
    if (!resumeText) {
      alert("Please upload your resume first before starting the interview.");
      return;
    }

    setInterviewStatus("preparing");
    const questions = await generateQuestionsWithStatus();

    if (questions.length > 0) {
      setGeneratedQuestions(questions);
      setCurrentQuestionIndex(0); // 👈 start at the first question
    }

    // Don't start recording here — wait until user clicks "Reply"
  };





  const generateQuestions = async (): Promise<string[]> => {
    if (!resumeText) {
      alert("Please upload your resume first.");
      return [];
    }

    const response = await fetch("http://localhost:11434/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "interviewer-ai",
        prompt: `Here is a candidate's resume:\n\n${resumeText}\n\nGenerate 1 interview question covering either technical skills, notice period, behavioral aspects, or project experience. Return just the question, no intro or labels.`,
        temperature: 0.5,
        stream: false,
      }),
    });

    const result = await response.json();
    const rawText = result.response || result;
    const questions = rawText
      .split(/\n+/)
      .map((q: string) => q.trim())
      .filter((q: string) => q && q.length > 10);

    setGeneratedQuestions(questions);
    return questions; // Explicitly return the questions array
  };

  const startRecording = async () => {
    setInterviewStatus("recording");
  
    const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mediaRecorder = new MediaRecorder(audioStream);
    const audioChunks: Blob[] = [];
  
    mediaRecorder.ondataavailable = (e) => audioChunks.push(e.data);
    mediaRecorder.start();
  
    let secondsPassed = 0;
    const intervalId = setInterval(async () => {
      await captureGaze(updateGaze);
      secondsPassed += 2;
  
      if (secondsPassed >= 30) {
        clearInterval(intervalId);
        mediaRecorder.stop();
      }
    }, 2000);
  
    mediaRecorder.onstop = async () => {
      const audioBlob = new Blob(audioChunks, { type: "audio/webm" });
      const formData = new FormData();
      formData.append("file", audioBlob, "recording.webm");
  
      // ✅ Include current question for analysis
      const question = generatedQuestions[currentQuestionIndex ?? 0];
      if (question) {
        formData.append("question", question);
      }
  
      const res = await fetch("http://localhost:8000/analyze-audio", {
        method: "POST",
        body: formData,
      });
  
      const audioData = await res.json();
      showInterviewSummary(audioData);
      setInterviewStatus("done");
  
      // Move to next question or end
      setTimeout(() => {
        setIsAnswering(false);
        setCountdown(30);
        if ((currentQuestionIndex ?? 0) + 1 < generatedQuestions.length) {
          setCurrentQuestionIndex((prev) => (prev ?? 0) + 1);
        } else {
          setCurrentQuestionIndex(null); // All questions done
        }
      }, 1000);
    };
  };
  

  const handleResumeUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const formData = new FormData();
    formData.append("file", file);

    const res = await fetch("http://localhost:8000/upload-resume", {
      method: "POST",
      body: formData,
    });

    const data = await res.json();
    setResumeText(data.text);
  };


  const handleSingleCapture = async () => {
    // Optional: test one-shot gaze capture
    if (!videoRef.current) return;

    const canvas = document.createElement("canvas");
    canvas.width = videoRef.current.videoWidth;
    canvas.height = videoRef.current.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), "image/jpeg");
    });

    if (!blob) return;

    const formData = new FormData();
    formData.append("file", blob, "snapshot.jpg");

    const res = await fetch("http://localhost:8000/analyze-gaze", {
      method: "POST",
      body: formData,
    });

    const data = await res.json();
    alert(`Eye contact: ${data.eye_contact}`);
  };
  const generateTip = (summary: any) => {
    const tips: string[] = [];

    if (summary.eyeContact < 60) tips.push("Maintain better eye contact.");
    if (summary.pitchScore < 40) tips.push("Try to sound more confident.");
    if (summary.emotion === "nervous") tips.push("Relax and speak steadily.");

    return tips.length > 0 ? tips.join(" ") : "Great job! You sound confident.";
  };


  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-white py-12 px-4 flex flex-col items-center">
      <h1 className="text-4xl font-bold text-blue-800 mb-10 drop-shadow-md">
        🎙️ AI Interview Analyzer
      </h1>
      {loadingStatus && (
        <div className="fixed inset-0 bg-black/90 z-50 flex items-center justify-center">
          <div className="text-lg font-semibold text-white text-center animate-pulse px-6 py-4 rounded-xl shadow-lg bg-white/10 backdrop-blur-md">
            {loadingStatus === "analyzing" && "🔍 Analyzing your resume..."}
            {loadingStatus === "almost_done" && "✅ Almost done analyzing..."}
            {loadingStatus === "generating" && "🤖 Generating interview questions..."}
          </div>
        </div>
      )}



      {/* Interview Section */}
      <div className="bg-white rounded-2xl shadow-lg border border-blue-100 w-full max-w-4xl p-6 mb-6">
        {/* Status Messages */}
        <div className="mb-4">
          {interviewStatus === "recording" && !loadingStatus && (
            <div className="text-yellow-600 font-semibold mb-4 animate-pulse">
              🎙️ Interview in progress... Please speak and maintain eye contact.
            </div>
          )}

          {interviewStatus === "done" && currentQuestionIndex === generatedQuestions.length && (
            <div className="text-green-600 font-semibold mb-4">
              ✅ Interview complete! Here are your results:
            </div>
          )}

        </div>


        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="flex flex-col items-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              width={360}
              height={270}
              className="rounded-xl shadow-md border border-gray-300 mirror"
            />

            <div className="mt-4 space-y-2 w-full">
              <button
                onClick={handleStartInterview}
                disabled={interviewStatus === "recording"}
                className={`mt-4 px-4 py-2 ${interviewStatus === "recording" ? "bg-blue-300" : "bg-blue-600"
                  } text-white rounded`}
              >
                {interviewStatus === "recording" ? "Recording..." : "Start Interview"}
              </button>

              <button
                onClick={handleSingleCapture}
                className="w-full py-2 bg-gray-600 hover:bg-gray-700 text-white font-semibold rounded shadow transition"
              >
                👁️ Test Gaze Once
              </button>
            </div>
          </div>

          {/* Insights */}
          {interviewStatus === "done" && currentQuestionIndex === generatedQuestions.length && (
            <div>
              <h2 className="text-xl font-semibold text-blue-700 mb-4">📊 Interview Insights</h2>
              <p className="mb-4 text-green-600 text-sm">💡 Tip: {generateTip(interviewResults)}</p>

              <div className="space-y-4">
                {interviewResults.eyeContactPercent !== null ? (
                  <>
                    {/* Eye Contact */}
                    <div>
                      <label className="text-gray-600 font-medium flex items-center mb-1">
                        👁️ Eye Contact
                        <span className="ml-auto text-sm font-bold bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full">
                          {interviewResults.eyeContactPercent}%
                        </span>
                      </label>
                      <div className="w-full bg-gray-200 rounded-full h-2.5">
                        <div
                          className="h-full rounded-full bg-blue-500 transition-all"
                          style={{ width: `${interviewResults.eyeContactPercent}%` }}
                        />
                      </div>
                    </div>

                    {/* Emotion */}
                    <div>
                      <label className="text-gray-600 font-medium flex items-center mb-1">
                        {getEmoji(interviewResults.emotion)} Emotion
                        <span className="ml-auto text-sm font-bold bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full">
                          {formatEmotion(interviewResults.emotion)}
                        </span>
                      </label>
                      <div className="w-full bg-gray-200 rounded-full h-2.5">
                        <div
                          className={`h-full rounded-full ${getEmotionColor(interviewResults.emotion)} transition-all`}
                          style={{ width: `${interviewResults.pitchScore || 50}%` }}
                        />
                      </div>
                    </div>

                    {/* Pitch Score */}
                    <div>
                      <label className="text-gray-600 font-medium flex items-center mb-1">
                        🎤 Engagement
                        <span className="ml-auto text-sm font-bold bg-purple-100 text-purple-800 px-2 py-0.5 rounded-full">
                          {interviewResults.pitchScore}/100
                        </span>
                      </label>
                      <div className="w-full bg-gray-200 rounded-full h-2.5">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-purple-400 to-pink-500"
                          style={{ width: `${interviewResults.pitchScore || 0}%` }}
                        />
                      </div>
                    </div>

                    {/* Avg Pitch */}
                    <div className="pt-3 mt-3 border-t text-sm text-gray-700 flex justify-between">
                      <div className="flex items-center gap-2">
                        🎯 Vocal Pitch:{" "}
                        <span className="font-semibold text-pink-600">{interviewResults.avgPitch} Hz</span>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${(interviewResults.avgPitch || 0) > 180
                        ? "bg-red-100 text-red-800"
                        : (interviewResults.avgPitch || 0) > 150
                          ? "bg-yellow-100 text-yellow-800"
                          : "bg-green-100 text-green-800"
                        }`}>
                        {(interviewResults.avgPitch || 0) > 180
                          ? "High"
                          : (interviewResults.avgPitch || 0) > 150
                            ? "Medium"
                            : "Low"}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-center h-full">
                    <div className="text-center text-gray-500 text-sm">
                      📋 Start an interview to see your performance summary
                    </div>
                  </div>
                )}



              </div>
            </div>
          )}
          {generatedQuestions.length > 0 && currentQuestionIndex !== null && currentQuestionIndex < generatedQuestions.length && (
            <div className="mt-6">
              <h3 className="text-blue-700 font-semibold mb-2">🤖 AI-Generated Interview Questions:</h3>
              <div className="space-y-4">
                <p className="text-lg font-medium text-gray-800">
                  Q{currentQuestionIndex + 1}: {generatedQuestions[currentQuestionIndex]}
                </p>

                {!isAnswering ? (
                  <button
                    className="px-4 py-2 bg-green-600 text-white rounded shadow hover:bg-green-700"
                    onClick={() => {
                      setIsAnswering(true);
                      setCountdown(30);
                      setInterviewStatus("recording");
                      startRecording();
                    }}
                  >
                    🎙️ Reply
                  </button>
                ) : (
                  <div className="text-yellow-700 font-bold text-xl">
                    ⏳ {countdown} seconds remaining...
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Resume Upload */}
      <div className="bg-white/90 border border-gray-200/80 rounded-xl p-6 w-full max-w-4xl shadow-sm mt-6 backdrop-blur-sm">
        <h2 className="text-xl font-semibold text-blue-700 mb-4">📄 Upload Resume</h2>
        <input
          type="file"
          accept=".pdf"
          onChange={handleResumeUpload}
          className="block w-full text-sm text-gray-800 bg-gray-100 border border-gray-300 rounded px-3 py-2 mb-4"
        />

        {resumeText && (
          <div className="bg-white/20 border border-gray-200/40 p-4 rounded-lg max-h-64 overflow-y-auto text-sm whitespace-pre-wrap text-gray-800">
            <h3 className="text-blue-600 font-semibold mb-2">Extracted Resume Text:</h3>
            {resumeText}
          </div>
        )}
      </div>
    </div>
  );

}
