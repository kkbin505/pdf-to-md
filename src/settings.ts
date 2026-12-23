import { App, PluginSettingTab, Setting, Notice, Platform, requireApiVersion } from 'obsidian';
import PDFToMDPlugin from '../main';
import {
  Provider,
  ModelInfo,
  PROVIDERS,
  FALLBACK_MODELS,
  DEFAULT_MODELS,
  fetchModels,
} from './model-list';

export type { Provider, ModelInfo };

export interface PDFToMDSettings {
  provider: Provider;
  /** Selected model id per provider */
  models: Record<Provider, string>;
  /** Optional manual model id; overrides the dropdown when non-empty */
  customModel: string;
  /** Extra instructions appended to the built-in prompt */
  customInstructions: string;
  /** Model lists fetched from each provider's API */
  cachedModels: Partial<Record<Provider, ModelInfo[]>>;
  /** Timestamp (ms) of the last successful fetch per provider */
  cachedAt: Partial<Record<Provider, number>>;
  localBaseUrl: string;
  dpi: number;
  timeout: number;
  conflictResolution: 'overwrite' | 'skip' | 'timestamp' | 'by-model';
}

export const DEFAULT_SETTINGS: PDFToMDSettings = {
  provider: 'qwen',
  models: { ...DEFAULT_MODELS },
  customModel: '',
  customInstructions: '',
  cachedModels: {},
  cachedAt: {},
  localBaseUrl: 'http://localhost:11434/v1',
  dpi: 150,
  timeout: 60,
  conflictResolution: 'by-model',
};

/** The model id actually sent to the API. */
export function getActiveModel(settings: PDFToMDSettings): string {
  return (
    settings.customModel.trim() ||
    settings.models[settings.provider] ||
    DEFAULT_MODELS[settings.provider]
  );
}

export class PDFToMDSettingTab extends PluginSettingTab {
  plugin: PDFToMDPlugin;
  private refreshing = new Set<Provider>();

  constructor(app: App, plugin: PDFToMDPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  /** Fetch the model list for a provider and store it in the cache. */
  private async refreshModels(provider: Provider, silent: boolean): Promise<void> {
    if (this.refreshing.has(provider)) {
      if (!silent) new Notice('Model list refresh already in progress…', 3000);
      return;
    }
    const apiKey = this.plugin.apiKeys.get(provider) ?? '';
    if (!apiKey && provider !== 'local') {
      if (!silent) new Notice('⚠️ API key not configured — cannot fetch model list.', 5000);
      return;
    }

    this.refreshing.add(provider);
    try {
      const models = await fetchModels(provider, apiKey, this.plugin.settings.localBaseUrl);
      if (models.length === 0) {
        if (!silent) new Notice('No usable models returned by the API. Keeping the current list.', 5000);
        return;
      }
      this.plugin.settings.cachedModels[provider] = models;
      this.plugin.settings.cachedAt[provider] = Date.now();
      await this.plugin.saveSettings();
      if (!silent) new Notice(`✓ Loaded ${models.length} models`, 3000);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`Failed to fetch models for ${provider}:`, e);
      if (!silent) new Notice(`❌ Failed to fetch model list: ${msg}`, 8000);
    } finally {
      this.refreshing.delete(provider);
    }
    // Re-render only if this provider is still the one shown
    if (this.plugin.settings.provider === provider) this.display();
  }

  private addModelSettings(): void {
    const { containerEl } = this;
    const settings = this.plugin.settings;
    const provider = settings.provider;
    const cached = settings.cachedModels[provider];
    const list: ModelInfo[] = cached && cached.length > 0 ? cached : FALLBACK_MODELS[provider];
    const current = settings.models[provider] || DEFAULT_MODELS[provider];

    const cachedAt = settings.cachedAt[provider];
    const status = cached && cachedAt
      ? `List updated ${new Date(cachedAt).toLocaleString()}.`
      : 'Using built-in list.';

    new Setting(containerEl)
      .setName('Model')
      .setDesc(`${status} Click 🔄 to fetch the latest models from the provider.`)
      .addDropdown(dropdown => {
        list.forEach(m => { dropdown.addOption(m.id, m.name); });
        if (!list.some(m => m.id === current)) {
          dropdown.addOption(current, `${current} (not in list)`);
        }
        dropdown.setValue(current).onChange(async value => {
          settings.models[provider] = value;
          await this.plugin.saveSettings();
        });
      })
      .addExtraButton(button =>
        button
          .setIcon('refresh-cw')
          .setTooltip('Refresh model list')
          .onClick(() => this.refreshModels(provider, false))
      );

    new Setting(containerEl)
      .setName('Custom model ID (optional)')
      .setDesc('Overrides the dropdown above. Use this for a model that is not in the list.')
      .addText(text =>
        text
          .setPlaceholder(current)
          .setValue(settings.customModel)
          .onChange(async value => {
            settings.customModel = value.trim();
            await this.plugin.saveSettings();
          })
      );
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    // 🔒 Security notice (hidden for local — no key needed)
    if (this.plugin.settings.provider !== 'local') {
      const notice = containerEl.createDiv({ cls: 'pdf-to-md-security-notice' });
      notice.createEl('strong', { text: 'Security: ' });
      if (Platform.isIosApp) {
        notice.appendText('API keys are stored securely in ');
        notice.createEl('strong', { text: 'iOS Keychain' });
        notice.appendText(' and are not synced.');
      } else {
        notice.appendText('API keys are read from environment variables only. ');
        notice.createEl('strong', { text: 'No API keys are stored on disk.' });
      }
      notice.createEl('br');
      const small = notice.createEl('small');
      small.appendText('See ');
      small.createEl('a', { text: 'documentation', href: 'https://github.com/kkbin505/pdf-to-md' });
      small.appendText(' for setup instructions.');
    }

    // Provider selection
    new Setting(containerEl)
      .setName('Provider')
      .setDesc('AI service used for recognition')
      .addDropdown(dropdown => {
        PROVIDERS.forEach(p => { dropdown.addOption(p.id, p.name); });
        dropdown.setValue(this.plugin.settings.provider).onChange(async value => {
          const provider = value as Provider;
          this.plugin.settings.provider = provider;
          this.plugin.settings.customModel = '';
          await this.plugin.saveSettings();
          this.display();
          // First time on this provider: fetch its model list in the background
          if (!this.plugin.settings.cachedModels[provider]?.length) {
            void this.refreshModels(provider, true);
          }
        });
      });

    // Provider-specific settings (API key / base URL)
    this.displayProviderSettings();

    // Model selection
    this.addModelSettings();

    // Extra prompt instructions
    new Setting(containerEl)
      .setName('Additional instructions (optional)')
      .setDesc('Added after the built-in prompt for every provider. If the two conflict, yours should win. Leave empty for the default behavior.')
      .addTextArea(text => {
        text.inputEl.rows = 4;
        text.inputEl.addClass('pdf-to-md-instructions');
        text
          .setPlaceholder('Example: keep crossed-out text as ~~strikethrough~~')
          .setValue(this.plugin.settings.customInstructions)
          .onChange(async value => {
            this.plugin.settings.customInstructions = value;
            await this.plugin.saveSettings();
          });
      });

    // DPI setting
    new Setting(containerEl)
      .setName('PDF Rendering DPI')
      .setDesc('Higher DPI = better quality but slower')
      .addSlider(slider => {
        const label = createSpan({ cls: 'pdf-to-md-slider-value', text: `${this.plugin.settings.dpi}` });
        slider.sliderEl.insertAdjacentElement('afterend', label);

        slider
          .setLimits(50, 300, 50)
          .setValue(this.plugin.settings.dpi)
          .onChange(async value => {
            this.plugin.settings.dpi = value;
            label.textContent = `${value}`;
            await this.plugin.saveSettings();
          });
      })
      .addExtraButton(button =>
        button.setIcon('reset').onClick(async () => {
          this.plugin.settings.dpi = 200;
          await this.plugin.saveSettings();
          this.display();
        })
      );

    // Timeout setting
    new Setting(containerEl)
      .setName('API Timeout (seconds)')
      .setDesc('Maximum time to wait for API response')
      .addText(text =>
        text
          .setPlaceholder('60')
          .setValue(String(this.plugin.settings.timeout))
          .onChange(async value => {
            const num = parseInt(value);
            if (!isNaN(num) && num > 0) {
              this.plugin.settings.timeout = num;
              await this.plugin.saveSettings();
            }
          })
      );


    // File conflict handling
    new Setting(containerEl)
      .setName('File Conflict Resolution')
      .setDesc('What to do if output file already exists')
      .addDropdown(dropdown =>
        dropdown
          .addOption('overwrite', 'Overwrite existing file')
          .addOption('skip', 'Skip (do not generate)')
          .addOption('timestamp', 'Add timestamp (e.g., file_20250515_110430.md)')
          .addOption('by-model', 'Add model name (e.g., file_qwen.md) - Recommended')
          .setValue(this.plugin.settings.conflictResolution)
          .onChange(async value => {
            this.plugin.settings.conflictResolution = value as PDFToMDSettings['conflictResolution'];
            await this.plugin.saveSettings();
          })
      );
  }

  private displayProviderSettings(): void {
    const provider = this.plugin.settings.provider;

    switch (provider) {
      case 'openai':
        this.addProviderSetting(
          'openai',
          'OpenAI API Key Status',
          'Get from https://platform.openai.com/api-keys',
          'OPENAI_API_KEY'
        );
        break;
      case 'qwen':
        this.addProviderSetting(
          'qwen',
          'Alibaba DashScope API Key Status',
          'Get from https://dashscope.console.aliyun.com/apiKey',
          'DASHSCOPE_API_KEY'
        );
        break;
      case 'gemini':
        this.addProviderSetting(
          'gemini',
          'Google Gemini API Key Status',
          'Get from Google AI Studio / Generative AI console',
          'GEMINI_API_KEY'
        );
        break;
      case 'claude':
        this.addProviderSetting(
          'claude',
          'Anthropic API Key Status',
          'Get from https://console.anthropic.com/settings/keys',
          'ANTHROPIC_API_KEY'
        );
        break;
      case 'local':
        this.addLocalSettings();
        break;
    }
  }

  private addLocalSettings(): void {
    const { containerEl } = this;

    new Setting(containerEl)
      .setName('Base URL')
      .setDesc('OpenAI-compatible endpoint (Ollama, LM Studio, llama.cpp, vLLM, etc.). Pick a vision model below (e.g. gemma3, llava, qwen2.5vl).')
      .addText(text =>
        text
          .setPlaceholder('http://localhost:11434/v1')
          .setValue(this.plugin.settings.localBaseUrl)
          .onChange(async value => {
            this.plugin.settings.localBaseUrl = value.trim() || 'http://localhost:11434/v1';
            await this.plugin.saveSettings();
          })
      );

    if (Platform.isIosApp) {
      // Keep this check alone in its `if`: the community scanner ignores `a && requireApiVersion()`.
      if (requireApiVersion('1.11.4')) {
        const secretStorage = this.app.secretStorage;
        const isConfigured = !!this.plugin.apiKeys.get('local');
        new Setting(containerEl)
          .setName('API Key')
          .setDesc('Optional — stored securely in iOS Keychain (not synced). Leave empty for local endpoints.')
          .addText(text => {
            text.inputEl.type = 'password';
            text.setPlaceholder(isConfigured ? '••••••••••••••••' : 'Enter API key (optional)...')
              .onChange(async value => {
                const val = value.trim();
                this.plugin.apiKeys.set('local', val);
                try {
                  // SecretStorage has no delete; an empty value clears the key.
                  secretStorage.setSecret('pdf-to-md-local-key', val);
                } catch (e) {
                  console.error('Failed to save local API key to Keychain:', e);
                  new Notice('Failed to save API key to Keychain', 5000);
                }
              });
          });
      }
    } else if (!Platform.isAndroidApp) {
      // Desktop only: show optional env var status
      const envValue = this.getEnvValue('LOCAL_LLM_API_KEY');
      new Setting(containerEl)
        .setName('API Key (Optional)')
        .setDesc('Set environment variable `LOCAL_LLM_API_KEY` if your endpoint requires authentication. Not needed for local servers.')
        .addText(text =>
          text
            .setValue(envValue ? '✓ Configured' : '✗ Not set (optional)')
            .setDisabled(true)
        );
    }
    // Android: no API key UI
  }

  private addProviderSetting(
    provider: string,
    keyLabel: string,
    keyDesc: string,
    envVarName: string
  ): void {
    const { containerEl } = this;

    if (Platform.isIosApp) {
      // Keep this check alone in its `if`: the community scanner ignores `a && requireApiVersion()`.
      if (requireApiVersion('1.11.4')) {
        const secretStorage = this.app.secretStorage;
        const isConfigured = !!this.plugin.apiKeys.get(provider);
        new Setting(containerEl)
          .setName(keyLabel)
          .setDesc(`${keyDesc}\n**Stored securely in iOS Keychain (not synced).**`)
          .addText(text => {
            text.inputEl.type = 'password';
            text.setPlaceholder(isConfigured ? '••••••••••••••••' : 'Enter API key...')
              .onChange(async value => {
                const val = value.trim();
                if (!val) return;
                this.plugin.apiKeys.set(provider, val);
                try {
                  secretStorage.setSecret(`pdf-to-md-${provider}-key`, val);
                } catch (e) {
                  console.error(`Failed to save secret for ${provider}:`, e);
                  new Notice(`Failed to save API key to Keychain`, 5000);
                }
              });
          });
        return;
      }
    }

    const envValue = this.getEnvValue(envVarName);

    // Show API Key status (read-only)
    new Setting(containerEl)
      .setName(keyLabel)
      .setDesc(`${keyDesc}\n**Environment Variable:** \`${envVarName}\``)
      .addText(text =>
        text
          .setPlaceholder('Loading from environment variable...')
          .setValue(envValue ? '✓ Configured' : '✗ Not configured')
          .setDisabled(true)
      )
      .addButton(button => {
        button.buttonEl.addClass(envValue ? 'pdf-to-md-key-found' : 'pdf-to-md-key-missing');
        return button
          .setButtonText(envValue ? 'Found' : 'Missing')
          .onClick(async () => {
            if (envValue) {
              new Notice(`✓ ${envVarName} is configured`, 3000);
            } else {
              new Notice(
                `⚠️ ${envVarName} not found.\n\nPlease set the environment variable and restart Obsidian.`,
                5000
              );
            }
          });
      });
  }

  private getEnvValue(envVarName: string): string | null {
    try {
      if (typeof process !== 'undefined' && process.env) {
        return process.env[envVarName] || null;
      }
    } catch {
      // Silently fail if not in Electron environment
    }
    return null;
  }
}
