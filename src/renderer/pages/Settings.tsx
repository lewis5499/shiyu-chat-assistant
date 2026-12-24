import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  KeyRound,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { useApp } from '../context';
import { Modal, cx, formatBytes } from '../components';
import { ComboInput } from '../controls';

const DEFAULT_BASE = 'https://api.deepseek.com';
const MODEL_OPTIONS = ['deepseek-flash', 'deepseek-v4-pro'];

interface ConfirmState {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  action: () => Promise<void>;
}

export default function Settings() {
  const app = useApp();
  const { workspace, settings, refresh, refreshSettings, toast, dataDir, hasSafeStorage, version, navigate, openImport } = app;
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.model);
  const [provider, setProvider] = useState<'deepseek' | 'ollama'>(settings.provider);
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState(settings.ollamaBaseUrl);
  const [ollamaModel, setOllamaModel] = useState(settings.ollamaModel);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [mask, setMask] = useState(settings.maskBeforeSend);
  const [busy, setBusy] = useState<'save' | 'test' | 'clear' | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [savedHint, setSavedHint] = useState('');
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const localWechatSync = !!workspace.wechatSync && workspace.wechatSync.dbDir !== 'session';

  useEffect(() => {
    setBaseUrl(settings.baseUrl);
    setModel(settings.model);
    setProvider(settings.provider);
    setOllamaBaseUrl(settings.ollamaBaseUrl);
    setOllamaModel(settings.ollamaModel);
    setMask(settings.maskBeforeSend);
  }, [settings.baseUrl, settings.model, settings.provider, settings.ollamaBaseUrl, settings.ollamaModel, settings.maskBeforeSend]);

  const dirty = provider !== settings.provider || baseUrl !== settings.baseUrl || model !== settings.model
    || ollamaBaseUrl !== settings.ollamaBaseUrl || ollamaModel !== settings.ollamaModel
    || mask !== settings.maskBeforeSend || !!apiKey.trim();
  const workspaceSize = JSON.stringify(workspace).length;

  async function saveAndMaybeTest(test: boolean) {
    if (busy) return;
    setBusy(test ? 'test' : 'save');
    setSavedHint('');
    setTestResult(null);
    try {
      const saved = await window.shiyu.saveSettings({
        provider,
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        ollamaBaseUrl: ollamaBaseUrl.trim(),
        ollamaModel: ollamaModel.trim(),
        maskBeforeSend: mask,
        apiKey: apiKey.trim() || undefined,
      });
      await refreshSettings();
      setApiKey('');
      setSavedHint('设置已保存在这台电脑上。');
      toast(provider === 'ollama' ? '本机 Ollama 设置已保存。' : 'DeepSeek 设置已保存。', 'success');
      if (test) {
        const res = await window.shiyu.testConnection();
        setTestResult({ ok: res.ok, message: res.message });
      }
      void saved;
    } catch (error) {
      const message = (error as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      setTestResult({ ok: false, message });
      toast(`保存没有成功：${message}`, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function testOnly() {
    if (busy) return;
    if (provider === 'deepseek' && !settings.hasKey && !apiKey.trim()) {
      setTestResult({ ok: false, message: '请先粘贴 DeepSeek API Key 并保存。' });
      return;
    }
    setBusy('test');
    setTestResult(null);
    try {
      const res = await window.shiyu.testConnection();
      setTestResult({ ok: res.ok, message: res.message });
    } catch (error) {
      setTestResult({ ok: false, message: (error as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function toggleWechatSync() {
    if (syncBusy || !workspace.wechatSync) return;
    setSyncBusy(true);
    try {
      const next = await window.shiyu.setWechatSyncEnabled(!workspace.wechatSync.enabled);
      await refresh();
      toast(next.wechatSync?.enabled ? (localWechatSync ? '已开启本机微信自动同步。' : '已开启导出文件自动更新。') : (localWechatSync ? '已暂停本机微信自动同步。' : '已暂停导出文件自动更新。'), 'success');
    } catch (error) {
      toast(`切换自动同步没有成功：${(error as Error).message}`, 'error');
    } finally {
      setSyncBusy(false);
    }
  }

  async function clearKey() {
    if (busy) return;
    setBusy('clear');
    try {
      await window.shiyu.saveSettings({ provider, baseUrl: settings.baseUrl, model: settings.model, ollamaBaseUrl: settings.ollamaBaseUrl, ollamaModel: settings.ollamaModel, maskBeforeSend: mask, clearKey: true });
      await refreshSettings();
      setTestResult(null);
      setSavedHint('API Key 已移除，之后会使用本地分析。');
      toast('已移除 API Key。', 'success');
    } catch (error) {
      toast(`移除没有成功：${(error as Error).message}`, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function loadOllamaModels() {
    if (loadingModels) return;
    setLoadingModels(true);
    try {
      const res = await window.shiyu.listOllamaModels(ollamaBaseUrl.trim() || undefined);
      setOllamaModels(res.models);
      if (res.ok) {
        toast(res.message, res.models.length ? 'success' : 'info');
        if (res.models.length && !res.models.some((name) => name === ollamaModel || name.replace(/:latest$/, '') === ollamaModel.replace(/:latest$/, ''))) {
          setOllamaModel(res.models[0]);
        }
      } else {
        toast(res.message, 'error');
      }
    } catch (error) {
      toast(`读取本机模型失败：${(error as Error).message}`, 'error');
    } finally {
      setLoadingModels(false);
    }
  }

  async function runConfirm() {
    if (!confirm || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirm.action();
      setConfirm(null);
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setConfirmBusy(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>设置</h1>
        </div>
      </div>

      <div className="page-body">
        <div className="settings-grid">
          <div className="settings-main">
            <section className="card settings-card">
              <div className="settings-card-head">
                <div className="settings-title">
                  <span className="settings-icon blue"><Sparkles size={18} /></span>
                  <div><h2>AI 模型设置</h2></div>
                </div>
                <span className={cx('engine-badge', settings.aiReady ? 'engine-ai' : 'engine-local')}>
                  {settings.aiReady ? <Sparkles size={11} /> : <span className="engine-dot" />}
                  {settings.provider === 'ollama' ? '本机 Ollama' : settings.hasKey ? '已配置 DeepSeek' : '尚未配置 DeepSeek'}
                </span>
              </div>
              <div className="provider-tabs" role="tablist" aria-label="AI 模型来源">
                <button type="button" role="tab" aria-selected={provider === 'deepseek'} className={cx('provider-tab', provider === 'deepseek' && 'active')} onClick={() => setProvider('deepseek')}>
                  <Sparkles size={15} />
                  <span><strong>DeepSeek API</strong><small>云端、稳定，按 token 计费</small></span>
                </button>
                <button type="button" role="tab" aria-selected={provider === 'ollama'} className={cx('provider-tab', provider === 'ollama' && 'active')} onClick={() => setProvider('ollama')}>
                  <Cpu size={15} />
                  <span><strong>本机 Ollama</strong><small>连接指定的 Ollama 服务</small></span>
                </button>
              </div>

              {provider === 'deepseek' ? (
              <div className="settings-form-grid">
                <label className="field span-2">
                  <span>DeepSeek API Key</span>
                  <div className="key-input-wrap">
                    <KeyRound size={14} />
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={settings.hasKey ? `已保存：${settings.keyHint}；留空则保持不变` : '在这里粘贴 DeepSeek API Key（以 sk- 开头）'}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button type="button" className="icon-btn inline" onClick={() => setShowKey((v) => !v)} title={showKey ? '隐藏' : '显示'}>
                      {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  <small className="field-help">
                    {hasSafeStorage ? 'API Key 使用系统安全存储加密保存在本机。' : '系统安全存储不可用，暂时无法保存 API Key。'}
                  </small>
                </label>
                <label className="field">
                  <span>接口地址</span>
                  <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={DEFAULT_BASE} spellCheck={false} />
                </label>
                <div className="field">
                  <span>模型</span>
                  <ComboInput
                    value={model}
                    options={MODEL_OPTIONS}
                    onChange={setModel}
                    ariaLabel="模型"
                    placeholder="deepseek-flash"
                  />
                  <small className="field-help">deepseek-flash：快速整理；deepseek-v4-pro：开启思考，适合复杂分析。旧版 chat / reasoner 会自动迁移到这两项。</small>
                </div>
              </div>
              ) : (
              <div className="settings-form-grid ollama-form">
                <label className="field span-2">
                  <span>Ollama 地址</span>
                  <input value={ollamaBaseUrl} onChange={(e) => setOllamaBaseUrl(e.target.value)} placeholder="http://127.0.0.1:11434" spellCheck={false} />
                  <small className="field-help">默认 http://127.0.0.1:11434。填写非本机地址时，相关文字将发送到对应服务器。</small>
                </label>
                <div className="field span-2">
                  <span>Ollama 模型</span>
                  <div className="ollama-model-row">
                    <ComboInput
                      value={ollamaModel}
                      options={ollamaModels.length ? ollamaModels : ['qwen3:8b', 'deepseek-r1:32b', 'llama3.1:8b', 'gemma3:4b']}
                      onChange={setOllamaModel}
                      ariaLabel="Ollama 模型"
                      placeholder="qwen3:8b"
                    />
                    <button type="button" className="btn secondary small" onClick={loadOllamaModels} disabled={loadingModels || !!busy}>
                      {loadingModels ? <span className="spinner" /> : <RefreshCw size={13} />} 读取本机模型
                    </button>
                  </div>
                  {ollamaModels.length > 0 && (
                    <div className="ollama-model-chips">
                      {ollamaModels.map((name) => (
                        <button type="button" key={name} className={cx('tone-chip', ollamaModel === name && 'active')} onClick={() => setOllamaModel(name)}>{name}</button>
                      ))}
                    </div>
                  )}
                  <small className="field-help">推荐 qwen3:8b（约 5.2 GB）：结构化整理和日常回复够用，CPU 也能跑。先在终端执行 ollama pull qwen3:8b；本地生成会比 DeepSeek 慢，长聊天会自动降低分段大小并串行处理。</small>
                </div>
              </div>
              )}

              <div className="settings-toggle-row">
                <div>
                  <strong>发送前自动隐藏敏感信息</strong>
                  <p>会把手机号、邮箱、身份证号和银行卡号替换成星号，原始聊天记录不会改变。</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={mask}
                  className={cx('switch', mask && 'on')}
                  onClick={() => setMask((v) => !v)}
                  title="切换发送前是否自动隐藏敏感信息"
                ><i /></button>
              </div>

              {testResult && (
                <div className={cx('inline-alert', 'compact', testResult.ok ? 'success' : 'error')}>
                  {testResult.ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
                  <div><strong>{testResult.ok ? '连接成功' : '连接没有成功'}</strong><span>{testResult.message}</span></div>
                </div>
              )}
              {savedHint && !testResult && (
                <div className="settings-saved"><Check size={13} /> {savedHint}</div>
              )}
              <div className="settings-card-foot">
                <div className="settings-foot-left">
                  {provider === 'deepseek' && (
                    <button className="link-btn" onClick={() => window.shiyu.openExternal('https://platform.deepseek.com/api_keys')}>
                      获取 DeepSeek API Key <ExternalLink size={12} />
                    </button>
                  )}
                  {provider === 'deepseek' && settings.hasKey && (
                    <button className="link-btn danger" onClick={clearKey} disabled={busy === 'clear'}>
                      移除已保存的 API Key
                    </button>
                  )}
                  {provider === 'ollama' && (
                    <span className="settings-foot-note">无需 API Key，使用上方地址</span>
                  )}
                </div>
                <div className="settings-foot-actions">
                  <button className="btn secondary" onClick={testOnly} disabled={!!busy || (provider === 'deepseek' && !settings.hasKey && !apiKey.trim())}>
                    {busy === 'test' ? <span className="spinner" /> : <Server size={14} />} 测试连接
                  </button>
                  <button className="btn primary" onClick={() => saveAndMaybeTest(true)} disabled={!!busy}>
                    {busy === 'save' || busy === 'test' ? <span className="spinner" /> : <Check size={15} />}
                    {dirty || (provider === 'deepseek' ? !settings.hasKey : settings.provider !== 'ollama') ? '保存并测试连接' : '重新保存并测试连接'}
                  </button>
                </div>
              </div>
            </section>

            <details className="card settings-card settings-details">
              <summary>数据会发送到哪里？</summary>
              <div className="details-body">
                <p><strong>在这台电脑上：</strong>导入、统计、查找和导出都在本机完成。</p>
                <p><strong>DeepSeek：</strong>只有你主动生成总结、提问、纠偏、生成导图/画像或回复时，才会把所选范围内的文字发送给 DeepSeek。不上传附件原件。API Key 会发送至你设置的服务地址用于鉴权，使用自定义地址前请确认可信。</p>
                <p><strong>本机 Ollama：</strong>选择「本机 Ollama」后，这些请求只发送到你填写的本机地址（默认 127.0.0.1:11434），不经过拾语的服务器；首次调用会加载模型，可能较慢。若把地址改成局域网/远程主机，请自行确认对方可信。</p>
                <p><strong>请注意：</strong>AI 可能会说错，请以原始聊天记录为准。请只处理你本人或已获授权的聊天记录。</p>
              </div>
            </details>
          </div>

          <aside className="settings-side">
            <section className="card settings-card data-card">
                <div className="inspector-head"><h3>本机数据</h3>{workspace.demo && <span className="demo-badge">示例工作区</span>}</div>
              <div className="data-path-box">
                <FolderOpen size={15} />
                <span title={dataDir}>{displayDataPath(dataDir)}</span>
                <button className="icon-btn inline" title="复制数据文件夹路径" onClick={async () => { await navigator.clipboard.writeText(dataDir); toast('数据文件夹路径已复制。', 'success'); }}><Copy size={13} /></button>
              </div>
              <div className="data-stats-grid">
                <div><span>聊天</span><strong>{workspace.chats.length}</strong></div>
                <div><span>消息</span><strong>{workspace.messages.length}</strong></div>
                <div><span>总结</span><strong>{workspace.reports.length}</strong></div>
                <div><span>占用空间</span><strong>{formatBytes(workspaceSize)}</strong></div>
              </div>
              <div className="settings-button-stack">
                <button className="btn primary wide small" onClick={openImport}><Upload size={14} /> 导入聊天记录</button>
                <button className="btn secondary wide small" onClick={() => window.shiyu.openDataDir().catch((e) => toast((e as Error).message, 'error'))}><FolderOpen size={14} /> 打开数据文件夹</button>
                <button className="btn secondary wide small" onClick={async () => {
                  try {
                    const res = await window.shiyu.exportWorkspaceBackup();
                    if (!res.canceled && res.path) toast(`备份已保存到 ${res.path}`, 'success');
                  } catch (e) { toast(`备份没有成功：${(e as Error).message}`, 'error'); }
                }}><Database size={14} /> 备份工作区（不含附件）</button>
                <button className="btn secondary wide small" onClick={() => setConfirm({
                  title: '要从备份恢复吗？',
                  body: '会用你选择的备份文件替换当前所有聊天记录、总结、聊天上下文和待办事项。这一步不能撤销，也不会删除本机的图片、语音等文件。建议先备份当前数据。',
                  confirmLabel: '选择备份文件并恢复',
                  action: async () => {
                    const res = await window.shiyu.restoreWorkspaceBackup();
                    if (!res.canceled && res.workspace) {
                      await refresh();
                      toast('已从备份恢复。', 'success');
                    }
                  },
                })}><Upload size={14} /> 从备份恢复</button>
              </div>
              <div className="data-divider" />
              <div className="settings-button-stack">
                <button className="btn secondary wide small" onClick={() => setConfirm({
                title: '要导入示例数据吗？',
        body: '会用虚构的「星云 2.0」示例数据替换当前所有内容，包括聊天记录、总结和聊天上下文。AI 模型设置不会改变。建议先备份当前数据。',
                confirmLabel: '导入示例数据',
                  action: async () => {
                    await window.shiyu.resetDemo();
                    await refresh();
                    setConfirm(null);
                toast('已导入示例数据。', 'success');
                    navigate('dashboard');
                  },
              })}><RotateCcw size={14} /> 导入示例数据</button>
                <button className="btn secondary wide small danger-text" onClick={() => setConfirm({
                  title: '要清空拾语里的聊天数据吗？',
        body: '只会删除拾语自己保存的副本：导入/同步的聊天记录、复制到拾语的图片和语音、总结、聊天上下文、待办、提问记录以及拾语的自动备份；AI 模型设置会保留。\n\n不会删除或修改微信/QQ 的原始聊天记录和微信数据库文件，也不会删除你已导出到别处的归档 ZIP。此操作不能撤销，建议先备份。',
                  confirmLabel: '清空拾语数据',
                  danger: true,
                  action: async () => {
                    await window.shiyu.clearAll();
                    await refresh();
                    setConfirm(null);
              toast('拾语里的聊天数据已清空；微信/QQ 原始数据未受影响。', 'info');
                    navigate('dashboard');
                  },
                })} title="只清除拾语保存的副本，不会删除微信/QQ 的原始数据" ><Trash2 size={14} /> 清空拾语数据</button>
              </div>
            </section>

            {workspace.wechatSync && (
              <section className="card settings-card wechat-sync-card">
                <div className="inspector-head">
                  <h3>{localWechatSync ? '本机微信自动同步' : '导出文件自动更新'}</h3>
                  <span className={cx('sync-badge', workspace.wechatSync.enabled && 'is-on')}>
                    {workspace.wechatSync.enabled ? '同步中' : '已关闭'}
                  </span>
                </div>
                <p className="sync-desc">
                  {workspace.wechatSync.accountName} · 跟踪 {workspace.wechatSync.chatUsernames.length} 个会话。{localWechatSync
                    ? '每 5 秒检查一次，只补已导入会话的新消息；收到的和发出的都会同步，重启后继续，退出后停止。'
                    : '每 10 秒检查一次，只追加新消息；退出后需重新选择文件。'}
                </p>
                {workspace.wechatSync.lastError ? (
                  <p className="sync-error"><AlertTriangle size={15} /> {workspace.wechatSync.lastError}</p>
                ) : (
                  <p className="sync-meta">
                    启用时每 {localWechatSync ? 5 : 10} 秒检查一次{workspace.wechatSync.lastSyncAt ? ` · 上次读取 ${new Date(workspace.wechatSync.lastSyncAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}` : ''}
                  </p>
                )}
                <button className="btn secondary wide small" disabled={syncBusy} onClick={async () => {
                  setSyncBusy(true);
                  try {
                    const result = await window.shiyu.refreshExports();
                    if (!result.added) toast('已检查，没有新消息。', 'success');
                  } catch (e) { toast((e as Error).message, 'error'); }
                  finally { setSyncBusy(false); }
                }}>立即检查</button>
                <button className="btn secondary wide small" onClick={toggleWechatSync} disabled={syncBusy}>
                  {syncBusy ? <span className="spinner" /> : <RefreshCw size={14} />}
                  {workspace.wechatSync.enabled ? '暂停自动同步' : '开启自动同步'}
                </button>
              </section>
            )}

            <section className="card settings-card about-card">
              <div className="about-logo"><span>拾</span></div>
              <div>
                <strong>拾语 <em>ShiYu</em></strong>
                <span>版本 {version} · 个人独立开发</span>
                <small className="about-copyright">© 2026 lewis5499. All rights reserved.</small>
                <small>Author: lewis5499 · 与任何机构或学校无关</small>
              </div>
            </section>
          </aside>
        </div>
      </div>

      <Modal
        open={!!confirm}
        title={confirm?.title || ''}
        icon={confirm?.danger ? <AlertTriangle size={18} /> : <CircleHelp size={18} />}
        width={540}
        onClose={() => { if (!confirmBusy) setConfirm(null); }}
        footer={
          <>
            <button className="btn secondary" onClick={() => setConfirm(null)} disabled={confirmBusy}>取消</button>
            <button className={cx('btn', confirm?.danger ? 'danger' : 'primary')} onClick={runConfirm} disabled={confirmBusy}>
              {confirmBusy ? <span className="spinner" /> : confirm?.danger ? <Trash2 size={14} /> : <Check size={14} />}
              {confirm?.confirmLabel || '确认'}
            </button>
          </>
        }
      >
        <p className="confirm-body">{confirm?.body}</p>
      </Modal>
    </>
  );
}

function FileSearchIcon() {
  return <HardDrive size={18} />;
}

function displayDataPath(dir: string): string {
  return dir
    .replace(/^[A-Za-z]:\\Users\\[^\\]+\\AppData\\Roaming(?=\\|$)/i, '%APPDATA%')
    .replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/i, '%USERPROFILE%');
}
