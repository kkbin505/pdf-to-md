# pdf-to-md

Writing by hand aligns more naturally with the flow of thought than typing in my mind.

This tool converts handwritten notes to Markdown using AI, designed as a seamless Obsidian Plugin.
![alt text](img/obsidian_pdf_to_md.gif)

**[中文文档](README_zh.md)** | **English**
---

## 🆓 Free Local Option: GLM-OCR (No API Key Required)

If you want free, offline PDF/image recognition without any API key, GLM-OCR is the best option I've tested:

- **Speed**: ~6 seconds per page
- **VRAM**: ~4.8 GB (fits on an RTX 2060 or equivalent)
- **Cost**: completely free, runs locally via [Ollama](https://ollama.com)

**Setup:**
```bash
ollama pull glm-ocr:bf16
```

Then in plugin settings:
- Provider → **Local (Ollama / LM Studio / llama.cpp)**
- Model → click 🔄 and pick `glm-ocr:bf16`


---

## 📖 A little history

While studying control theory, I fell in love with the handwriting experience of the **iFlytek Smart Notebook**. However, organizing notes in **Obsidian** proved frustrating: the native OCR was terrible at recognizing mathematical formulas.

I developed this plugin to solve that problem. It leverages powerful Vision Language Models (**Gemini**, **GPT**, **Claude**, **Qwen**, or a local model) to provide:
- **Accurate Mixed Recognition:** Seamlessly handles text and complex formulas
- **LaTeX Math Formulas:** Converts equations into clear Obsidian-renderable LaTeX ($...$ and $$...$$)
- **Cost-Effective & Flexible:** Choose cheap, fast, or ultra-accurate models inside Obsidian

---

## 🎉 Obsidian Plugin

An all-in-one Obsidian plugin that converts handwritten PDFs to Markdown in a single click!

**Key Features:**
- 📄 Right-click any PDF → "Convert to Markdown"
- 📊 Real-time progress tracking with visual progress bar
- 🔐 Secure API key management (read-only environment variables check)
- ⚙️ Configurable DPI, timeout, retry, and file conflict handling
- 🤖 Support
   - GPT
   - Alibaba Qwen (千问)
   - Claude
   - Google Gemini
   - Local LLM (ollama)

### Plugin Installation

**Method 1: Obsidian Plugin Marketplace (Recommended)**
1. Open Obsidian → Settings → Community Plugins
2. Search for "pdf-to-md"
3. Click Install and Enable

**Method 2: Manual Installation**
1. Download `main.js` and `manifest.json` from the latest [GitHub Release](https://github.com/kkbin505/pdf-to-md/releases)
2. Copy them into your vault:
   ```
   <your-vault>/.obsidian/plugins/pdf-to-md/
   ├── main.js
   └── manifest.json
   ```
3. Restart Obsidian and enable the plugin

**Method 3: Build from Source**
1. Clone the repo:
   ```bash
   git clone https://github.com/kkbin505/pdf-to-md.git
   cd pdf-to-md
   ```
2. Install dependencies and build:
   ```bash
   npm install
   npm run build
   ```
3. Copy the built files into your vault:
   ```bash
   cp main.js manifest.json <your-vault>/.obsidian/plugins/pdf-to-md/
   ```
4. Restart Obsidian and enable the plugin

### Plugin Quick Start

**1️⃣ Configure Environment Variables**

**Important:** pdf-to-md reads API keys from environment variables only. No API keys are stored on disk. This is more secure.

**Get Your API Keys:**
- **Alibaba Qwen (Recommended):** https://dashscope.console.aliyun.com/apiKey
- **OpenAI:** https://platform.openai.com/api-keys
- **Google Gemini:** https://aistudio.google.com/
- **Anthropic Claude:** https://platform.claude.com/settings/workspaces/default/keys

**Set Environment Variables:**

| Provider | Env Variable | Example |
|---|---|---|
| Alibaba Qwen | `DASHSCOPE_API_KEY` | `sk-xxx...` |
| OpenAI | `OPENAI_API_KEY` | `sk-proj-xxx...` |
| Google Gemini | `GEMINI_API_KEY` | `AIzaSyxxx...` |
| Anthropic Claude | `ANTHROPIC_API_KEY` | `sk-ant-xxx...` |


**Mac/Linux:**
```bash
# Edit ~/.bashrc or ~/.zshrc (Mac users use ~/.zprofile), add:
export DASHSCOPE_API_KEY='sk-xxx...'
export OPENAI_API_KEY='sk-proj-xxx...'
export GEMINI_API_KEY='AIzaSyxxx...'
export ANTHROPIC_API_KEY='sk-ant-xxx...'

# Save and reload:
source ~/.bashrc  # or source ~/.zshrc
```
**⚠️ Restart Obsidian** after setting environment variables (complete restart required, not just reload).

**2️⃣ Select AI Provider**

Open Obsidian Settings → PDF to Markdown:
- Choose a **Provider**, then pick a **Model**.
- Click 🔄 next to the model dropdown to fetch the provider's current model list from its API, so retired models disappear and new ones show up without a plugin update. Until you refresh, a small built-in list is used.
- Need a model the list doesn't show? Type it in **Custom model ID**.

**3️⃣ Convert PDF/image**

1. Find PDF/image in Obsidian file browser
2. Right-click → **"Convert to Markdown"**
3. Wait for conversion (progress bar shows status)
4. Converted `.md` file is auto-saved

**4️⃣ Convert images embedded in notes** *(new)*

Right-click any image inside an open note → **"Convert Image to Markdown"**. The recognized text and formulas are inserted directly below the image in the same note — no new file is created.


![pdf](example/page1.jpg)

### Qwen

![pdf](example/gpt5.4-mini.jpg)

### GPT

![pdf](example\qwen.jpg)

### Supported AI Models

Each provider's model list is fetched live from its API (click 🔄 in settings), so retired models disappear and new ones appear without a plugin update. These are the defaults:

| Provider | Default model | Env variable | Cost |
|---|---|---|---|
| **Google Gemini** 🏆 | `gemini-3.8-flash` | `GEMINI_API_KEY` | Free tier |
| **OpenAI** | `gpt-5.6-luna` | `OPENAI_API_KEY` | Paid |
| **Anthropic Claude** | `claude-haiku-5-5` | `ANTHROPIC_API_KEY` | Paid |
| **Alibaba Qwen** | `qwen3-vl-plus` | `DASHSCOPE_API_KEY` | Paid (cheap) |
| **Local** (Ollama / LM Studio / llama.cpp) | `glm-ocr:bf16` | — | Free, offline |

#### 💡 Recommendation Guide

| Priority | Recommended | Reason |
|---|---|---|
| **1️⃣ Best free cloud** | Gemini `gemini-3.8-flash` | Free, and more accurate than `gpt-5.4-mini` on handwritten notes in our tests |
| **2️⃣ Free & offline** | Local `glm-ocr:bf16` | No API key, nothing leaves your machine |
| **3️⃣ China users** | Qwen `qwen3-vl-plus` | Cheapest paid option, fast from mainland China |
| **4️⃣ Already paying** | OpenAI `gpt-5.6-luna` / Claude `claude-haiku-5-5` | Excellent quality |
| **❌ Not recommended** | iFlytek Spark | Poor formula recognition, text-only |

<details>
<summary>🧪 Earlier benchmark (older models, 2 pages of handwritten Scratch.pdf)</summary>

Some of these models have since been retired (e.g. `qwen-vl-plus`).

| Provider | Model | Input/Output tokens | Quality | Cost/Page |
|---|---|---|---|---|
| **Gemini** | gemini-2.5-flash | 638/552 | Excellent | $0 (Free) |
| **Qwen** | qwen-vl-plus | 2824/589 | Excellent | $0.00048 |
| **Claude** | claude-haiku-4-5-20251001 | 3156/629 | Excellent | $0.00315 |
| **OpenAI** | gpt-5.4-mini | 5550/566 | Excellent | $0.00335 |
| **iFlytek** | Spark | - | Poor | $0 (Free) |

</details>


### Plugin Settings

| Option | Default | Description |
|---|---|---|
| **Provider** | Alibaba Qwen | AI service to use |
| **Model** | qwen3-vl-plus | Model list fetched from the provider's API (🔄 to refresh) |
| **Custom model ID** | (empty) | Overrides the dropdown with any model id |
| **Additional instructions** | (empty) | Your own rules, added after the built-in prompt, e.g. `keep crossed-out text as ~~strikethrough~~` |
| **API Key Status** | Auto-detect | Shows environment variable status (read-only) |
| **PDF Rendering DPI** | 150 | Higher DPI = better quality but slower (100-400) |
| **API Timeout** | 60s | Maximum wait time for API response |
| **Max Retries** | 3 | Number of retry attempts on failure |
| **File Conflict Handling** | Model-based naming | How to handle existing output files |

**File Conflict Strategies:**
- **Overwrite:** Replace existing file (⚠️ loses previous content)
- **Skip:** Don't generate if file exists
- **Add Timestamp:** Append timestamp to filename
- **Model-based Naming (Recommended):** Append model name (e.g., `my_notes_qwen3-vl-plus.md`)

---

## 📊 Performance

### Real Results

See actual output from different models:
- [Qwen Result](example/Scratch_qwen.md) - Best cost-effectiveness
- [OpenAI Result](example/Scratch_openai.md) - Highest accuracy
- [Original PDF](example/Scratch.pdf) - Input example

---



## 🤝 Contributing

Issues and Pull Requests are welcome!

---

## 📄 License

MIT License

---

**Enjoy pdf-to-md! If you find it helpful, please consider giving it a Star ⭐ on GitHub!**
