from fastapi import FastAPI, File, UploadFile, Form
from fastapi.middleware.cors import CORSMiddleware
import cv2
import numpy as np
import mediapipe as mp
from io import BytesIO
from fastapi import UploadFile
import soundfile as sf
import librosa
import subprocess
import os
import fitz  # PyMuPDF

app = FastAPI()

# Allow frontend to call backend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # For dev only
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize face mesh with more detailed configuration
mp_face_mesh = mp.solutions.face_mesh
face_mesh = mp_face_mesh.FaceMesh(
    static_image_mode=True,
    max_num_faces=1,
    refine_landmarks=True,
    min_detection_confidence=0.5
)

def get_gaze_direction(landmarks, image_width, image_height):
    # Eye landmarks (left and right)
    left_eye = [33, 160, 158, 133, 153, 144]  # Left eye landmarks
    right_eye = [362, 385, 387, 263, 373, 380]  # Right eye landmarks
    
    # Get eye aspect ratio to check if eyes are open
    def eye_aspect_ratio(eye_points):
        # Compute the euclidean distances between the vertical eye landmarks
        A = np.linalg.norm(np.array([
            landmarks.landmark[eye_points[1]].x - landmarks.landmark[eye_points[5]].x,
            landmarks.landmark[eye_points[1]].y - landmarks.landmark[eye_points[5]].y
        ]))
        B = np.linalg.norm(np.array([
            landmarks.landmark[eye_points[2]].x - landmarks.landmark[eye_points[4]].x,
            landmarks.landmark[eye_points[2]].y - landmarks.landmark[eye_points[4]].y
        ]))
        
        # Compute the euclidean distance between the horizontal eye landmarks
        C = np.linalg.norm(np.array([
            landmarks.landmark[eye_points[0]].x - landmarks.landmark[eye_points[3]].x,
            landmarks.landmark[eye_points[0]].y - landmarks.landmark[eye_points[3]].y
        ]))
        
        # Compute the eye aspect ratio
        ear = (A + B) / (2.0 * C)
        return ear
    
    # Calculate eye aspect ratio for both eyes
    left_ear = eye_aspect_ratio(left_eye)
    right_ear = eye_aspect_ratio(right_eye)
    avg_ear = (left_ear + right_ear) / 2.0
    
    # Simple head pose estimation using nose and chin
    nose_tip = landmarks.landmark[1]  # Using nose tip as reference
    chin = landmarks.landmark[152]    # Using chin as reference
    
    # Calculate horizontal position (simple left/right/center)
    x_diff = nose_tip.x - 0.5  # Center is 0.5
    
    if x_diff < -0.1:  # Adjust threshold as needed
        direction = "left"
    elif x_diff > 0.1:
        direction = "right"
    else:
        direction = "center"
    
    return direction, avg_ear

@app.post("/analyze-gaze")
async def analyze_gaze(file: UploadFile = File(...)):
    try:
        contents = await file.read()
        np_img = np.frombuffer(contents, np.uint8)
        img = cv2.imdecode(np_img, cv2.IMREAD_COLOR)
        
        if img is None:
            return {"eye_contact": "error", "message": "Failed to decode image"}
            
        img = cv2.flip(img, 1)

        img_rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        results = face_mesh.process(img_rgb)
        
        if not results.multi_face_landmarks:
            return {"eye_contact": "no-face-detected"}
            
        landmarks = results.multi_face_landmarks[0]
        height, width, _ = img.shape
        
        direction, eye_openness = get_gaze_direction(landmarks, width, height)
        
        # Check if eyes are open (simple threshold)
        if eye_openness < 0.2:  # Adjust threshold as needed
            return {"eye_contact": "eyes-closed"}
            
        return {"eye_contact": direction}
        
    except Exception as e:
        return {"eye_contact": "error", "message": str(e)}

@app.post("/upload-resume")
async def upload_resume(file: UploadFile = File(...)):
    contents = await file.read()
    with open("temp_resume.pdf", "wb") as f:
        f.write(contents)

    doc = fitz.open("temp_resume.pdf")
    text = ""
    for page in doc:
        text += page.get_text()

    return {"text": text.strip()}
    
@app.post("/analyze-audio")
async def analyze_audio(
    file: UploadFile = File(...),
    question: str = Form(...)  # You’ll send the question from frontend
):
    try:
        print("📥 Saving uploaded WebM audio...")
        contents = await file.read()
        with open("temp_audio.webm", "wb") as f:
            f.write(contents)

        print("🎧 Converting to WAV with ffmpeg...")
        subprocess.run(
            ["ffmpeg", "-y", "-i", "temp_audio.webm", "temp_audio.wav"],
            check=True
        )

        print("🧠 Transcribing with Whisper...")
        import whisper  # Make sure this is imported
        model = whisper.load_model("base")
        result = model.transcribe("temp_audio.wav")
        print("🔤 Transcription result:", result)

        transcribed_text = result["text"].strip()
        if not transcribed_text:
            return {"error": "Transcription returned empty text."}

        print("🎤 Transcribed text:", transcribed_text)

        # Calculate pitch as before
        y, sr = librosa.load("temp_audio.wav", sr=None)
        f0 = librosa.yin(y, fmin=50, fmax=350, sr=sr)
        f0 = f0[f0 > 0]

        if len(f0) == 0:
            return {"error": "No pitch detected in audio"}

        pitch_mean = float(np.mean(f0))
        pitch_score = int(np.clip(pitch_mean / 300 * 100, 0, 100))
        emotion = (
            "calm" if pitch_mean < 120 else
            "neutral" if pitch_mean < 180 else
            "nervous" if pitch_mean < 230 else
            "excited"
        )

        # === Now evaluate the correctness via Ollama ===
        import requests, json  # Ensure these are imported too
        prompt = f"""
You are an interview evaluator.

Here is the question:
"{question}"

Here is the candidate's answer:
"{transcribed_text}"

Evaluate the correctness of the answer on a scale of 0 to 100.
Explain your reasoning in one sentence.
Respond with JSON in this format:
{{"score": <number>, "feedback": "<reason>"}}
"""
        ollama_response = requests.post(
            "http://localhost:11434/api/generate",
            json={"model": "interviewer-ai", "prompt": prompt, "stream": False}
        )
        ollama_json = ollama_response.json()
        evaluation = json.loads(ollama_json.get("response", "{}"))

        return {
            "emotion": emotion,
            "pitch_score": pitch_score,
            "pitch_mean": pitch_mean,
            "samples": len(f0),
            "transcript": transcribed_text,
            "answer_score": evaluation.get("score", 0),
            "answer_feedback": evaluation.get("feedback", "No feedback.")
        }

    except Exception as e:
        print("❌ ERROR:", str(e))
        return {"error": str(e)}

    finally:
        for f in ["temp_audio.webm", "temp_audio.wav"]:
            if os.path.exists(f):
                os.remove(f)
