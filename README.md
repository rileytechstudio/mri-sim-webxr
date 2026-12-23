# MRI Explorer — First-Person Pediatric MRI Prep (WebXR & iPad)

A zero-build, static **WebXR + iPad** first-person MRI simulation designed for **Certified Child Life Specialists (CCLS)** in children's hospitals.

## How the Experience Works
1. **Sit on the Bed & Lay Back:** Put on the Meta Quest headset (or hold the iPad) and **lay back** on the pillow.
   - In **Meta Quest VR** (or iPad with Gyroscope), looking up/lying back **automatically starts** the ride—no controller buttons needed! (A single **🛏️ Lay Back & Start** button is also available.)
2. **Slide Into the Tunnel:** The bed glides smoothly head-first into the starry MRI bore while a gentle fan hum plays.
3. **Scan & Real-Time Stillness Feedback:** Realistic MRI pulse sequences (`Knocking`, `Woodpecker`, `Space Beeps`) play while a **3D Stillness Meter** on the bore ceiling above the child's eyes shows whether they are holding still (`Super Still! ✨`) or wiggling (`Tiny Wiggle — Hold Still!`).
4. **Slide Out & Sit Up:** When the scan finishes, a chime plays, the bed glides back out into the room, and the child is prompted to sit up.
5. **Always in Control:** Pressing **🔴 I Need a Break** (or pulling any Quest controller trigger) immediately pauses the scan and slides the bed back out.

## CCLS Controls (`⚙️`)
Tap the top-right **⚙️** icon to adjust:
- Practice scan length (`15s`, `25s`, `45s`)
- Tunnel theme (`Space Stars`, `Calm Ocean`, `Cozy Warm`)
- MRI sound volume & **Ear Protection** (low-pass muffle toggle)
- Auto-start when lying back

## Hosting on GitHub Pages (Free, HTTPS)
WebXR and iPad gyroscope permissions require **HTTPS**, which GitHub Pages provides automatically.

1. Push this folder to a GitHub repository.
2. Go to **Settings → Pages** and deploy from `main` / `(root)`.
3. Open the `https://<username>.github.io/<repo>/` URL on **iPad Safari** or **Meta Quest Browser** (tap **🥽 Enter VR**).

## Local Testing
```bash
python3 -m http.server 8080
```
Open `http://localhost:8080` in your browser.
