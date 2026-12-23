import { Plugin, Notice, TFile, Platform, requireApiVersion } from 'obsidian';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerSource from 'pdfjs-worker-source';
import { PDFToMDSettings, PDFToMDSettingTab, DEFAULT_SETTINGS, Provider, getActiveModel } from './src/settings';
import { DEFAULT_MODELS } from './src/model-list';
import { buildPrompt } from './src/prompt';

/** Old combined dropdown ids (≤ v0.2.x) → provider + API model, used only for migration. */
const LEGACY_MODEL_IDS: Record<string, { provider: Provider; model: string }> = {
  'openai-gpt-4o': { provider: 'openai', model: 'gpt-4o' },
  'openai-gpt-4o-mini': { provider: 'openai', model: 'gpt-4o-mini' },
  'openai-gpt-4.1': { provider: 'openai', model: 'gpt-4.1' },
  'openai-gpt-4.1-mini': { provider: 'openai', model: 'gpt-4.1-mini' },
  'openai-gpt-5.4-mini': { provider: 'openai', model: 'gpt-5.4-mini' },
  'openai-gpt-5.4': { provider: 'openai', model: 'gpt-5.4' },
  'gemini-3.5-flash': { provider: 'gemini', model: 'gemini-3.5-flash' },
  'gemini-2.5-flash': { provider: 'gemini', model: 'gemini-2.5-flash' },
  'gemini-2.5-flash-lite': { provider: 'gemini', model: 'gemini-2.5-flash-lite' },
  'gemini-2.5-pro': { provider: 'gemini', model: 'gemini-2.5-pro' },
  'qwen-vl-max': { provider: 'qwen', model: 'qwen-vl-max' },
  'qwen-vl-plus': { provider: 'qwen', model: 'qwen-vl-plus' },
  'qwen-vl-max-latest': { provider: 'qwen', model: 'qwen-vl-max-latest' },
  'claude-opus-4-7': { provider: 'claude', model: 'claude-opus-4-7' },
  'claude-sonnet-4-6': { provider: 'claude', model: 'claude-sonnet-4-6' },
  'claude-haiku-4-5': { provider: 'claude', model: 'claude-haiku-4-5-20251001' },
};

/** Settings as stored in data.json, including fields from older plugin versions. */
interface StoredSettings extends Omit<Partial<PDFToMDSettings>, 'provider'> {
  provider?: Provider | 'ollama';
  selectedModelId?: string;
  openaiModel?: string;
  qwenModel?: string;
  localModel?: string;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  customBaseUrl?: string;
  customModelName?: string;
}

/** Models the provider has removed (API returns 404) → replacement. */
const RETIRED_MODELS: Record<string, string> = {
  'qwen-vl-max': 'qwen3-vl-plus',
  'qwen-vl-plus': 'qwen3-vl-plus',
  'qwen-vl-max-latest': 'qwen3-vl-plus',
  'gemini-2.5-flash-lite-preview-06-17': 'gemini-2.5-flash',
};
import { PDFConverter } from './src/converter';
import { ModelProvider } from './src/providers/base';
import { OpenAICompatibleProvider } from './src/providers/openai-compat';
import { AnthropicProvider } from './src/providers/anthropic';

export default class PDFToMDPlugin extends Plugin {
  settings: PDFToMDSettings;
  apiKeys: Map<string, string> = new Map();  // Store API keys in memory
  private pdfWorkerUrl: string | null = null;

  private setupPdfWorker() {
    // The worker is bundled into main.js (see esbuild.config.mjs); no remote code is loaded.
    const blob = new Blob([pdfWorkerSource], { type: 'text/javascript' });
    this.pdfWorkerUrl = URL.createObjectURL(blob);
    pdfjsLib.GlobalWorkerOptions.workerSrc = this.pdfWorkerUrl;
  }

  async onload() {
    // Setup PDF.js worker
    this.setupPdfWorker();

    await this.loadSettings();

    // Load API keys
    await this.loadApiKeys();

    this.addSettingTab(new PDFToMDSettingTab(this.app, this));

    const supportedImageExtensions = ['png', 'jpg', 'jpeg', 'webp'];

    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file, source) => {
        if (!(file instanceof TFile)) return;

        if (file.extension === 'pdf') {
          menu.addItem(item =>
            item
              .setTitle('Convert to Markdown')
              .setIcon('file-text')
              .onClick(() => this.convertFile(file))
          );
        } else if (supportedImageExtensions.includes(file.extension.toLowerCase())) {
          // Detect if right-click came from inside an editor (link/embed menu)
          // vs from file explorer
          const fromEditor = source === 'link-context-menu' || source === 'embed-context-menu';

          menu.addItem(item =>
            item
              .setTitle('Convert Image to Markdown')
              .setIcon('image')
              .setSection('pdf-to-md')
              .onClick(() => {
                if (fromEditor) {
                  void this.convertImageInNoteFromFile(file);
                } else {
                  void this.convertFile(file);
                }
              })
          );
        }
      })
    );
  }

  onunload() {
    if (this.pdfWorkerUrl) URL.revokeObjectURL(this.pdfWorkerUrl);
  }

  private async loadApiKeys() {
    if (Platform.isIosApp) {
      // Keep this check alone in its `if`: the community scanner ignores `a && requireApiVersion()`.
      if (requireApiVersion('1.11.4')) {
        const secretStorage = this.app.secretStorage;
        const providers = ['openai', 'qwen', 'gemini', 'claude', 'local'];
        for (const provider of providers) {
          try {
            const key = secretStorage.getSecret(`pdf-to-md-${provider}-key`);
            if (key) {
              this.apiKeys.set(provider, key);
            }
          } catch (e) {
            console.error(`Failed to load secret key for ${provider}:`, e);
          }
        }
        return;
      }
    }

    const envVars: Record<string, string> = {
      'openai': 'OPENAI_API_KEY',
      'qwen': 'DASHSCOPE_API_KEY',
      'gemini': 'GEMINI_API_KEY',
      'claude': 'ANTHROPIC_API_KEY',
    };

    for (const [provider, envVar] of Object.entries(envVars)) {
      const value = this.getEnvValue(envVar);
      if (value) this.apiKeys.set(provider, value);
    }

    // LOCAL_LLM_API_KEY is optional — no warning if absent
    const localKey = this.getEnvValue('LOCAL_LLM_API_KEY');
    if (localKey) {
      this.apiKeys.set('local', localKey);
    }
  }

  private getEnvValue(envVarName: string): string | null {
    try {
      if (typeof process !== 'undefined' && process.env) {
        return process.env[envVarName] || null;
      }
    } catch {
      // Silently fail
    }
    return null;
  }

  private getApiKey(provider: string): string | null {
    return this.apiKeys.get(provider) || null;
  }

  private async convertFile(file: TFile) {
    let notice: Notice | null = null;
    try {
      const isPdf = file.extension === 'pdf';
      const isImage = ['png', 'jpg', 'jpeg', 'webp'].includes(file.extension.toLowerCase());

      if (!isPdf && !isImage) {
        new Notice('❌ Unsupported file type. Only PDF, PNG, JPG, JPEG, and WebP are supported.', 5000);
        return;
      }

      // Check if API key is configured (local provider key is optional)
      const apiKey = this.getApiKey(this.settings.provider) ?? '';
      if (!apiKey && this.settings.provider !== 'local') {
        const envVarMap: Record<string, string> = {
          openai: 'OPENAI_API_KEY',
          qwen: 'DASHSCOPE_API_KEY',
          gemini: 'GEMINI_API_KEY',
          claude: 'ANTHROPIC_API_KEY',
        };
        const providerNameMap: Record<string, string> = {
          openai: 'OpenAI',
          qwen: 'Alibaba Qwen',
          gemini: 'Google Gemini',
          claude: 'Anthropic Claude',
        };
        const envVar = envVarMap[this.settings.provider] ?? 'API_KEY';
        const providerName = providerNameMap[this.settings.provider] ?? this.settings.provider;

        new Notice(
          `❌ ${providerName} API Key not configured!\n\nPlease set environment variable: ${envVar}\n\nThen restart Obsidian.`,
          10000
        );
        console.error(`API Key missing. Environment variable: ${envVar}`);
        return;
      }

      notice = new Notice(`Starting ${isPdf ? 'PDF' : 'Image'} conversion...`, 0);

      const data = await this.app.vault.readBinary(file);

      const provider = this.createProvider(apiKey);
      const converter = new PDFConverter(provider, {
        timeout: this.settings.timeout * 1000,
        maxRetries: 3,
      });

      let startTime = Date.now();

      converter.setProgressCallback(progress => {
        const percent = Math.round((progress.current / progress.total) * 100);
        const elapsed = Math.round((Date.now() - startTime) / 1000);
        const bar = this.createProgressBar(percent);

        const message = `${bar} ${progress.status}\n[${progress.current}/${progress.total}] ${elapsed}s`;
        notice.setMessage(message);
      });

      let markdown: string;
      if (isPdf) {
        markdown = await converter.convertPdfBuffer(data, this.settings.dpi);
      } else {
        markdown = await converter.convertImageBuffer(data);
      }

      // Determine output path based on conflict resolution strategy
      const outputPath = this.getOutputPath(file);

      // Check if file exists
      const existingFile = this.app.vault.getAbstractFileByPath(outputPath);

      if (existingFile && this.settings.conflictResolution === 'skip') {
        notice.hide();
        new Notice(`File already exists: ${outputPath}. Skipped.`, 5000);
        return;
      }

      // Create or overwrite file
      if (existingFile && existingFile instanceof TFile) {
        await this.app.vault.modify(existingFile, markdown);
      } else {
        await this.app.vault.create(outputPath, markdown);
      }

      notice.setMessage(`✓ Converted to ${outputPath}`);
      window.setTimeout(() => notice.hide(), 3000);
    } catch (error) {
      notice?.hide();
      const message = error instanceof Error ? error.message : String(error);

      // Provide helpful error messages
      if (message.includes('Unauthorized') || message.includes('API key')) {
        new Notice(`❌ API Error: Invalid or expired API key. Please check your environment variables.`, 10000);
      } else if (message.includes('timeout')) {
        new Notice(`❌ Conversion timeout. Try increasing timeout in plugin settings or use a faster model.`, 10000);
      } else {
        new Notice(`Error: ${message}`, 10000);
      }

      console.error('Conversion error:', error);
    }
  }

  private getOutputPath(file: TFile): string {
    const ext = file.extension === 'pdf' ? '.pdf' : `.${file.extension}`;
    const basePath = file.path.replace(ext, '');
    const baseName = basePath.split('/').pop() || 'output';
    const dir = basePath.substring(0, basePath.length - baseName.length);

    switch (this.settings.conflictResolution) {
      case 'by-model': {
        const modelName = this.getModelDisplayName();
        return `${dir}${baseName}_${modelName}.md`;
      }
      case 'timestamp': {
        const now = new Date();
        const timestamp = now.toISOString().replace(/[:.]/g, '').substring(0, 15);
        return `${dir}${baseName}_${timestamp}.md`;
      }
      case 'skip':
      case 'overwrite':
      default:
        return `${dir}${baseName}.md`;
    }
  }

  private getModelDisplayName(): string {
    return getActiveModel(this.settings).replace(/[:/\\]/g, '-');
  }

  private createProgressBar(percent: number): string {
    const filled = Math.round((percent / 100) * 20);
    const empty = 20 - filled;
    const bar = '█'.repeat(filled) + '░'.repeat(empty);
    return `[${bar}] ${percent}%`;
  }

  private createProvider(apiKey: string): ModelProvider {
    const settings = this.settings;
    const modelName = getActiveModel(settings);
    const prompt = buildPrompt(settings.customInstructions);

    switch (settings.provider) {
      case 'openai':
        return new OpenAICompatibleProvider(
          {
            apiKey: apiKey,
            model: modelName,
            prompt,
          },
          'https://api.openai.com/v1'
        );

      case 'qwen':
        return new OpenAICompatibleProvider(
          {
            apiKey: apiKey,
            model: modelName,
            prompt,
          },
          'https://dashscope.aliyuncs.com/compatible-mode/v1',
          // Qwen 3.5+ thinks by default and can spend the whole budget before answering; OCR needs no reasoning.
          { enable_thinking: false }
        );

      case 'gemini':
        return new OpenAICompatibleProvider(
          {
            apiKey: apiKey,
            model: modelName,
            prompt,
          },
          'https://generativelanguage.googleapis.com/v1beta/openai/'
        );

      case 'claude':
        return new AnthropicProvider({ apiKey: apiKey, model: modelName, prompt });

      case 'local':
        return new OpenAICompatibleProvider(
          {
            apiKey: apiKey || '',
            model: modelName,
            prompt,
          },
          settings.localBaseUrl || 'http://localhost:11434/v1'
        );

      default:
        throw new Error(`Unknown provider: ${String(settings.provider)}`);
    }
  }

  async loadSettings() {
    const data = (await this.loadData()) as StoredSettings | null;

    // Migrate: rename 'ollama' provider to 'local'
    if (data?.provider === 'ollama') {
      data.provider = 'local';
      if (data.selectedModelId === 'ollama-local') data.selectedModelId = 'local-openai';
      if (data.ollamaBaseUrl) data.localBaseUrl = data.ollamaBaseUrl;
      if (data.ollamaModel) data.localModel = data.ollamaModel;
    }

    // Migrate: per-provider model map (replaces selectedModelId / openaiModel / qwenModel / localModel)
    if (data && !data.models) {
      const models: Record<Provider, string> = { ...DEFAULT_MODELS };
      if (data.openaiModel) models.openai = data.openaiModel;
      if (data.qwenModel) models.qwen = data.qwenModel;
      if (data.localModel) models.local = data.localModel;
      const legacy = data.selectedModelId ? LEGACY_MODEL_IDS[data.selectedModelId] : undefined;
      if (legacy) {
        models[legacy.provider] = legacy.model;
        data.provider = legacy.provider;
      }
      // One-time remap of retired models (only during migration, so later explicit choices are kept)
      for (const p of Object.keys(models) as Provider[]) {
        const replacement = RETIRED_MODELS[models[p]];
        if (replacement) models[p] = replacement;
      }
      data.models = models;
      delete data.selectedModelId;
      delete data.openaiModel;
      delete data.qwenModel;
      delete data.localModel;
      delete data.customBaseUrl;
      delete data.customModelName;
    }

    this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
    // Fill in providers missing from saved data; don't share object references with DEFAULT_SETTINGS
    this.settings.models = { ...DEFAULT_MODELS, ...(data?.models ?? {}) };
    this.settings.cachedModels = { ...(data?.cachedModels ?? {}) };
    this.settings.cachedAt = { ...(data?.cachedAt ?? {}) };
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  private async convertImageInNoteFromFile(file: TFile) {
    let notice: Notice | null = null;
    try {
      const editor = this.app.workspace.activeEditor?.editor;
      if (!editor) {
        new Notice('❌ No active editor found');
        return;
      }

      const apiKey = this.getApiKey(this.settings.provider) ?? '';
      if (!apiKey && this.settings.provider !== 'local') {
        new Notice('❌ API Key not configured');
        return;
      }

      notice = new Notice('Converting image...', 0);
      const imageData = await this.app.vault.readBinary(file);

      const provider = this.createProvider(apiKey);
      const converter = new PDFConverter(provider, {
        timeout: this.settings.timeout * 1000,
        maxRetries: 3,
      });

      const markdown = await converter.convertImageBuffer(imageData);

      // Find the line containing the image link in the editor
      const content = editor.getValue();
      const lines = content.split('\n');
      // Markdown links URL-encode the name (spaces become %20); wikilinks keep it as-is.
      const candidates = new Set<string>();
      for (const name of [file.name, file.path]) {
        candidates.add(name);
        candidates.add(encodeURI(name));
        candidates.add(name.replace(/ /g, '%20'));
      }
      const containsImage = (line: string) => [...candidates].some(c => line.includes(c));

      // Prefer the line under the cursor, in case the same image is embedded more than once.
      const cursorLine = editor.getCursor().line;
      const insertLine = containsImage(lines[cursorLine] ?? '') ? cursorLine : lines.findIndex(containsImage);

      if (insertLine === -1) {
        notice.hide();
        new Notice(`❌ Could not find the embed for ${file.name} in this note`, 8000);
        return;
      }

      const newContent =
        lines.slice(0, insertLine + 1).join('\n') +
        '\n\n' + markdown +
        '\n\n' +
        lines.slice(insertLine + 1).join('\n');

      editor.setValue(newContent);
      notice.setMessage(`✓ Image converted and inserted`);
      const done = notice;
      window.setTimeout(() => done.hide(), 2000);
    } catch (error) {
      notice?.hide();
      new Notice(`Error: ${error instanceof Error ? error.message : String(error)}`, 10000);
      console.error('Image conversion error:', error);
    }
  }

  private async convertImageInNote(imgElement: HTMLImageElement, src: string) {
    try {
      // Get the editor view
      const editor = this.app.workspace.activeEditor?.editor;
      if (!editor) {
        new Notice('❌ No active editor found');
        return;
      }

      // Resolve vault path from image src
      const vaultPath = this.resolveImagePath(src);
      if (!vaultPath) {
        new Notice('❌ Could not resolve image path');
        return;
      }

      // Read the image file
      const imageFile = this.app.vault.getAbstractFileByPath(vaultPath);
      if (!imageFile || !(imageFile instanceof TFile)) {
        new Notice('❌ Image file not found in vault');
        return;
      }

      const imageData = await this.app.vault.readBinary(imageFile);

      // Check API key
      const apiKey = this.getApiKey(this.settings.provider) ?? '';
      if (!apiKey && this.settings.provider !== 'local') {
        new Notice('❌ API Key not configured');
        return;
      }

      const notice = new Notice('Converting image...', 0);

      const provider = this.createProvider(apiKey);
      const converter = new PDFConverter(provider, {
        timeout: this.settings.timeout * 1000,
        maxRetries: 3,
      });

      const markdown = await converter.convertImageBuffer(imageData);

      // Find the image line in the editor and insert result below it
      const content = editor.getValue();
      const lines = content.split('\n');
      let insertLine = -1;

      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes(vaultPath)) {
          insertLine = i;
          break;
        }
      }

      if (insertLine === -1) {
        new Notice('❌ Could not find image line in editor');
        return;
      }

      // Insert result after the image line
      const newContent =
        lines.slice(0, insertLine + 1).join('\n') +
        '\n\n' + markdown +
        '\n\n' +
        lines.slice(insertLine + 1).join('\n');

      editor.setValue(newContent);
      notice.setMessage(`✓ Image converted and inserted`);
      window.setTimeout(() => notice.hide(), 2000);
    } catch (error) {
      new Notice(`Error: ${error instanceof Error ? error.message : String(error)}`, 10000);
      console.error('Image conversion error:', error);
    }
  }

  private resolveImagePath(src: string): string | null {
    try {
      // If it's a relative path from markdown, resolve it
      if (src.startsWith('../') || src.startsWith('./')) {
        // Get current file path and resolve relative path
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) return null;

        const dir = activeFile.parent?.path || '';
        // Simple path resolution
        let resolved = src;
        if (src.startsWith('../')) {
          const parts = dir.split('/');
          let upCount = 0;
          let remaining = src;
          while (remaining.startsWith('../')) {
            upCount++;
            remaining = remaining.slice(3);
          }
          const newPath = parts.slice(0, parts.length - upCount).join('/');
          resolved = newPath ? newPath + '/' + remaining : remaining;
        } else if (src.startsWith('./')) {
          resolved = (dir ? dir + '/' : '') + src.slice(2);
        }
        return resolved;
      }

      // If it's already a vault path
      if (!src.startsWith('http') && !src.startsWith('data:')) {
        return src;
      }
    } catch (e) {
      console.error('Error resolving image path:', e);
    }

    return null;
  }
}
