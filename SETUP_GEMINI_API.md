# Setting Up Gemini API Key

Your app requires a Google Gemini API key to analyze food labels. Follow these steps:

## Step 1: Get Your Gemini API Key

1. Go to [Google AI Studio](https://aistudio.google.com/app/apikey)
2. Sign in with your Google account
3. Click **"Create API Key"**
4. Select your project (or create a new one)
5. Copy the API key

## Step 2: Add the Key to Your .env File

1. Open `backend/.env` in your editor
2. Replace `YOUR_API_KEY_HERE` with your actual API key:

```
GEMINI_API_KEY=your_actual_api_key_here
```

**Example:**
```
GEMINI_API_KEY=AIzaSyDx1234567890abcdefghijklmnopqrst
```

## Step 3: Restart Your Backend Server

1. Stop the current server (Ctrl+C)
2. Run `npm start` again
3. Try uploading an image

## Troubleshooting

If you still get errors after adding the key:

1. **Check the backend console** - Look for detailed error messages
2. **Verify the key format** - Make sure there are no extra spaces
3. **Check API quota** - Visit [Google Cloud Console](https://console.cloud.google.com/) to verify your API quota

## Enable Gemini API in Google Cloud (if needed)

If you haven't enabled the API yet:

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Search for "Generative Language API"
3. Click **Enable**
4. Wait a few minutes for it to activate

Once your API key is configured, restart the server and try again!
