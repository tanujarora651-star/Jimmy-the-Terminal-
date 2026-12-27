import { useState } from 'react'
import { Btn, Panel, Pill } from '../components/ui'
import { pingBackend } from '../lib/backend'
import { useApp } from '../state/AppState'

export function SettingsView() {
  const { settings, updateSettings, lastBacktest, snapshots } = useApp()
  const [backendStatus, setBackendStatus] = useState('Not checked')

  return (
    <div className="space-y-3">
      <Panel title="Risk controls">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">
            Account equity (paper)
            <input
              className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
              type="number"
              value={settings.accountEquity}
              onChange={(e) => updateSettings({ accountEquity: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs text-muted">
            Risk per trade %
            <input
              className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
              type="number"
              value={settings.riskPerTradePct}
              onChange={(e) => updateSettings({ riskPerTradePct: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs text-muted">
            Max leverage
            <input
              className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
              type="number"
              min={1}
              max={50}
              value={settings.maxLeverage}
              onChange={(e) => updateSettings({ maxLeverage: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs text-muted">
            Max drawdown kill %
            <input
              className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
              type="number"
              value={settings.maxDrawdownPct}
              onChange={(e) => updateSettings({ maxDrawdownPct: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs text-muted">
            Taker fee bps
            <input
              className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
              type="number"
              value={settings.takerFeeBps}
              onChange={(e) => updateSettings({ takerFeeBps: Number(e.target.value) })}
            />
          </label>
          <label className="text-xs text-muted">
            Slippage bps
            <input
              className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
              type="number"
              value={settings.slippageBps}
              onChange={(e) => updateSettings({ slippageBps: Number(e.target.value) })}
            />
          </label>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Pill tone="gold">Default mode: PAPER</Pill>
          <Pill tone={settings.paperMode ? 'long' : 'short'}>{settings.paperMode ? 'Paper trading on' : 'Live requested'}</Pill>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!settings.paperMode}
            onChange={(e) => updateSettings({ paperMode: !e.target.checked })}
            disabled={!lastBacktest?.passed}
          />
          Request live mode (locked until a backtest passes the validation gate)
        </label>
      </Panel>

      <Panel title="Optional Binance backend proxy">
        <p className="text-xs text-muted">
          API secrets stay on your machine in <code>server/</code>. The browser stores only this backend URL and token.
        </p>
        <input
          className="mt-2 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
          placeholder="http://127.0.0.1:8787"
          value={settings.backendUrl}
          onChange={(e) => updateSettings({ backendUrl: e.target.value })}
        />
        <input
          className="mt-2 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
          placeholder="Backend token"
          type="password"
          value={settings.backendToken}
          onChange={(e) => updateSettings({ backendToken: e.target.value })}
        />
        <Btn
          className="mt-2"
          onClick={() => {
            void pingBackend(settings.backendUrl, settings.backendToken).then((r) => setBackendStatus(r.detail))
          }}
        >
          Test backend
        </Btn>
        <p className="mt-2 text-xs text-muted">{backendStatus}</p>
      </Panel>

      <Panel title="Optional LLM narration">
        <input
          className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
          placeholder="LLM API key (stored locally only)"
          type="password"
          value={settings.llmApiKey}
          onChange={(e) => updateSettings({ llmApiKey: e.target.value })}
        />
        <input
          className="mt-2 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
          value={settings.llmBaseUrl}
          onChange={(e) => updateSettings({ llmBaseUrl: e.target.value })}
        />
        <input
          className="mt-2 w-full rounded-lg border border-line bg-panel-2 px-2 py-2 text-sm"
          value={settings.llmModel}
          onChange={(e) => updateSettings({ llmModel: e.target.value })}
        />
      </Panel>

      <Panel title="Live data sources">
        {(['BTC', 'GOLD'] as const).map((id) => (
          <div key={id} className="mb-3">
            <div className="text-sm font-medium">{id}</div>
            <ul className="mt-1 space-y-1 text-xs text-muted">
              {(snapshots[id]?.sources ?? []).map((s) => (
                <li key={s.id}>
                  {s.ok ? '●' : '○'} {s.label}: {s.detail}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Panel>
    </div>
  )
}
