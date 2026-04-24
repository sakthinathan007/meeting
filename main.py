from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
import bcrypt
import uuid
import random
import string
import bcrypt
import os

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

meetings = {}
rooms = {}

app.mount("/css", StaticFiles(directory="public/css"), name="css")
app.mount("/js", StaticFiles(directory="public/js"), name="js")


def generate_meeting_id():
    return str(uuid.uuid4())[:8].upper()


def generate_password():
    return ''.join(random.choices(string.ascii_uppercase + string.digits, k=6))


@app.get("/")
def home():
    return FileResponse("public/index.html")


@app.get("/join.html")
def join_page():
    return FileResponse("public/join.html")


@app.get("/room")
def room_page():
    return FileResponse("public/room.html")


@app.post("/api/meetings")
def create_meeting():
    meeting_id = generate_meeting_id()
    password = generate_password()

    hashed_password = bcrypt.hashpw(password.encode(), bcrypt.gensalt())

    meetings[meeting_id] = {
        "id": meeting_id,
        "hashed_password": hashed_password,
        "participants": []
    }

    return {
        "meetingId": meeting_id,
        "password": password,
        "link": f"http://localhost:8000/join.html?id={meeting_id}"
    }


@app.get("/api/meetings/{meeting_id}")
def check_meeting(meeting_id: str):
    if meeting_id not in meetings:
        return {"error": "Meeting not found"}

    return {
        "exists": True,
        "participants": len(meetings[meeting_id]["participants"])
    }


@app.websocket("/ws/{meeting_id}")
async def websocket_endpoint(websocket: WebSocket, meeting_id: str):
    await websocket.accept()

    if meeting_id not in rooms:
        rooms[meeting_id] = []

    rooms[meeting_id].append(websocket)

    try:
        while True:
            data = await websocket.receive_text()

            for connection in rooms[meeting_id]:
                if connection != websocket:
                    await connection.send_text(data)

    except WebSocketDisconnect:
        rooms[meeting_id].remove(websocket)