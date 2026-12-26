import React, { useEffect, useRef, useState } from "react";

// FleetSync is the hero visual. A management cluster (top) holds one ClusterProfile,
// stated in plain English and as the Kubernetes resource behind it. The managed clusters
// (bottom) are the ones it is deployed to. Sveltos picks the clusters matching the label
// selector, deploys the add-ons, picks up a newly registered cluster by itself and reverts
// a manual change (drift).
//
// The animation is a fixed sequence of steps. Everything rendered is derived from the
// current step, so there is no per-element animation state to keep in sync.

// --- Timeline ---

const Step = {
  Idle: 0,
  Select: 1,
  Deploy: 2,
  Synced: 3,
  NewCluster: 4,
  DeployNew: 5,
  SyncedNew: 6,
  Drift: 7,
  Reverted: 8,
} as const;

const LAST_STEP = Step.Reverted;

// How long each step stays on screen, indexed by step.
const STEP_DURATION_MS = [1200, 1700, 2000, 2000, 1700, 1900, 2000, 1900, 2600];

// Frame shown when the user prefers reduced motion: everything deployed, nothing moving.
const STATIC_STEP = Step.SyncedNew;

// --- Data ---

const TARGET_ENV = "prod";
const CHARTS = ["cilium", "cert-manager"];

// The one chart on one cluster that is changed by hand to show drift correction.
const DRIFT_CLUSTER = "prod-us";
const DRIFT_CHART = "cert-manager";

interface Cluster {
  name: string;
  provider: string;
  env: string;
  // A cluster that registers while the animation is running. It has a reserved slot.
  registersLater?: boolean;
}

const CLUSTERS: Cluster[] = [
  { name: "prod-eu", provider: "EKS", env: "prod" },
  { name: "prod-us", provider: "GKE", env: "prod" },
  { name: "prod-dc1", provider: "On-Prem", env: "prod" },
  { name: "staging", provider: "EKS", env: "staging" },
  { name: "dev", provider: "GKE", env: "dev" },
  { name: "prod-edge", provider: "Civo", env: "prod", registersLater: true },
];

type ChipStatus = "none" | "pending" | "deploying" | "ready" | "drift";

const CHIP_LABEL: Record<ChipStatus, string> = {
  none: "",
  pending: "queued",
  deploying: "deploying",
  ready: "ready",
  drift: "drifted",
};

// --- YAML shown in the editor panel ---

interface YamlLine {
  indent: number;
  key: string;
  value?: string;
  // The steps during which this line is highlighted.
  highlightSteps?: number[];
}

const SELECTOR_STEPS = [Step.Select, Step.NewCluster];
const CHARTS_STEPS = [Step.Deploy, Step.DeployNew];

// The same ClusterProfile in plain English. Each part lights up while Sveltos works on it.
interface IntentPart {
  text: string;
  highlightSteps?: number[];
}

const INTENT_PARTS: IntentPart[] = [
  { text: "In every cluster labeled " },
  { text: `env=${TARGET_ENV}`, highlightSteps: SELECTOR_STEPS },
  { text: ", deploy " },
  { text: "Cilium", highlightSteps: CHARTS_STEPS },
  { text: " and " },
  { text: "cert-manager", highlightSteps: CHARTS_STEPS },
  { text: "." },
];

const YAML_LINES: YamlLine[] = [
  { indent: 0, key: "kind", value: "ClusterProfile" },
  { indent: 0, key: "spec" },
  { indent: 1, key: "clusterSelector", highlightSteps: SELECTOR_STEPS },
  { indent: 2, key: "matchLabels", highlightSteps: SELECTOR_STEPS },
  { indent: 3, key: "env", value: TARGET_ENV, highlightSteps: SELECTOR_STEPS },
  { indent: 1, key: "helmCharts", highlightSteps: CHARTS_STEPS },
  { indent: 1, key: "- chartName", value: "cilium/cilium", highlightSteps: CHARTS_STEPS },
  { indent: 1, key: "- chartName", value: "jetstack/cert-manager", highlightSteps: CHARTS_STEPS },
];

// The YAML is shown in two columns to keep the visual short: the selector, then the charts.
const YAML_COLUMNS: YamlLine[][] = [YAML_LINES.slice(0, 5), YAML_LINES.slice(5)];

// --- What is on screen at a given step ---

function isVisible(cluster: Cluster, step: number): boolean {
  return !cluster.registersLater || step >= Step.NewCluster;
}

function matchesSelector(cluster: Cluster): boolean {
  return cluster.env === TARGET_ENV;
}

// A cluster is highlighted once Sveltos has evaluated the selector against it.
function isHighlighted(cluster: Cluster, step: number): boolean {
  return isVisible(cluster, step) && matchesSelector(cluster) && step >= Step.Select;
}

// The step at which Sveltos evaluates the selector against a cluster. A cluster that
// registers later is matched when it joins, the others when the selector is first applied.
function matchStep(cluster: Cluster): number {
  return cluster.registersLater ? Step.NewCluster : Step.Select;
}

// True only while the cluster is becoming a match, so it gets a one-off highlight on top of
// the steady matched look.
function isMatching(cluster: Cluster, step: number): boolean {
  return isHighlighted(cluster, step) && step === matchStep(cluster);
}

function chipStatus(cluster: Cluster, chart: string, step: number): ChipStatus {
  if (!isHighlighted(cluster, step)) {
    return "none";
  }

  const isDriftedChip = cluster.name === DRIFT_CLUSTER && chart === DRIFT_CHART;
  if (isDriftedChip && step === Step.Drift) {
    return "drift";
  }

  const deployStep = cluster.registersLater ? Step.DeployNew : Step.Deploy;
  const readyStep = cluster.registersLater ? Step.SyncedNew : Step.Synced;

  if (step >= readyStep) {
    return "ready";
  }
  if (step >= deployStep) {
    return "deploying";
  }
  return "pending";
}

function isInSync(cluster: Cluster, step: number): boolean {
  return CHARTS.every((chart) => chipStatus(cluster, chart, step) === "ready");
}

function visibleClusters(step: number): Cluster[] {
  return CLUSTERS.filter((cluster) => isVisible(cluster, step));
}

function selectedClusters(step: number): Cluster[] {
  return visibleClusters(step).filter(matchesSelector);
}

function captionFor(step: number): string {
  const selected = selectedClusters(step).length;
  const inSync = selectedClusters(step).filter((cluster) => isInSync(cluster, step)).length;

  switch (step) {
    case Step.Idle:
      return `Sveltos is watching ${visibleClusters(step).length} clusters`;
    case Step.Select:
      return `The selector env=${TARGET_ENV} matches ${selected} clusters`;
    case Step.Deploy:
      return "Deploying Cilium and cert-manager";
    case Step.Synced:
      return `${inSync} of ${selected} clusters in sync`;
    case Step.NewCluster:
      return `A new cluster registers with env=${TARGET_ENV}`;
    case Step.DeployNew:
      return "Sveltos deploys to it without any extra step";
    case Step.SyncedNew:
      return `${inSync} of ${selected} clusters in sync`;
    case Step.Drift:
      return `Manual change detected on ${DRIFT_CLUSTER}`;
    case Step.Reverted:
      return "Drift reverted, back to the desired state";
    default:
      return "";
  }
}

// --- Small components ---

const SveltosLogo = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size * 1.08} viewBox="0 0 275 296" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M252.987 210.152C251.646 214.968 249.525 219.615 246.758 223.945C241.089 232.837 232.843 240.156 223.342 246.028C215.37 250.949 206.608 255.163 197.433 258.321C196.926 258.458 196.43 258.585 195.923 258.712C196.324 257.972 196.704 257.234 197.074 256.494C212.594 248.742 225.548 237.115 233.751 223.322C239.843 213.078 243.285 201.682 243.95 190.192C244.647 177.962 241.226 166.482 238.133 154.675C240.593 156.787 242.873 159.153 244.963 161.677C248.416 167.824 250.992 174.467 252.734 181.12C255.215 190.646 255.648 200.615 252.987 210.152Z" fill="#009FE3" />
    <path d="M259.142 258.109C258.793 258.774 258.529 259.292 258.244 259.798C256.777 262.524 255.172 265.195 253.23 267.688C252.543 268.565 251.783 269.398 251.065 270.244C250.823 270.528 250.526 270.729 250.189 270.835C239.631 267.709 228.578 267.128 217.312 267.762C208.602 268.258 200.061 269.43 191.594 270.909H190.348C190.032 270.466 189.714 270.022 189.398 269.568C189.609 269.283 189.81 268.987 190.01 268.691C190.443 268.047 190.865 267.403 191.288 266.748C214.409 266.526 236.802 263.2 259.142 258.109Z" fill="#009FE3" />
    <path d="M123.415 217.095C142.923 203.149 159.851 185.746 171.485 164.619C177.156 154.319 181.509 143.285 184.263 131.848C189.72 109.181 188.836 85.4841 183.732 62.8397C180.171 47.0387 174.87 31.2438 167.786 16.6466C163.512 10.6433 158.821 5.01567 153.781 0C160.126 28.0714 167.143 55.3375 165.705 84.4026C164.353 111.724 157.281 138.789 144.775 163.134C123.835 203.9 87.8385 236.708 45.3188 253.783C53.6296 251.368 61.9282 248.841 70.2361 246.323C89.0808 238.804 107.052 228.793 123.415 217.095Z" fill="#1D70B8" />
    <path d="M112.434 148.323C115.468 129.504 113.266 110.243 107.692 92.1014C103.802 79.4442 98.4941 66.8992 91.8072 55.4421C87.9492 50.8159 83.7743 46.5215 79.3518 42.7475C86.2775 65.2346 93.7001 87.0236 94.3425 110.806C94.9472 133.163 90.8721 155.667 82.1975 176.295C67.6732 210.834 40.3786 239.828 6.78418 256.404C13.4079 253.916 20.0152 251.338 26.6304 248.766C41.5224 241.459 55.5462 232.175 68.1548 221.617C83.1873 209.03 95.8997 193.785 104.064 175.836C108.044 167.084 110.904 157.818 112.434 148.323Z" fill="#83CCED" />
  </svg>
);

function IntentSentence({ step }: { step: number }) {
  return (
    <p className="fleet-intent">
      {INTENT_PARTS.map((part, index) => {
        const highlighted = part.highlightSteps?.includes(step) ?? false;
        return (
          <span key={index} className={highlighted ? "is-highlighted" : part.highlightSteps ? "" : "is-plain"}>
            {part.text}
          </span>
        );
      })}
    </p>
  );
}

function YamlPanel({ step }: { step: number }) {
  return (
    <div className="fleet-panel">
      <div className="fleet-panel-header">
        <span className="fleet-window-dot" />
        <span className="fleet-window-dot" />
        <span className="fleet-window-dot" />
        <span className="fleet-filename">$ kubectl apply -f platform-addons.yaml</span>
      </div>
      <div className="fleet-yaml-columns">
        {YAML_COLUMNS.map((column, columnIndex) => {
          // Each column is indented from its own first line, so the right one starts flush left.
          const baseIndent = Math.min(...column.map((line) => line.indent));
          return (
            <pre key={columnIndex} className="fleet-yaml">
              {column.map((line, index) => {
                const highlighted = line.highlightSteps?.includes(step) ?? false;
                return (
                  <div key={index} className={`fleet-yaml-line ${highlighted ? "is-highlighted" : ""}`}>
                    <span style={{ paddingLeft: `${(line.indent - baseIndent) * 1.2}em` }}>
                      <span className="fleet-yaml-key">{line.key}</span>
                      <span className="fleet-yaml-punct">:</span>
                      {line.value && <span className="fleet-yaml-value"> {line.value}</span>}
                    </span>
                  </div>
                );
              })}
            </pre>
          );
        })}
      </div>
    </div>
  );
}

function ManagementCluster({ step }: { step: number }) {
  return (
    <div className="fleet-box fleet-box-mgmt">
      <div className="fleet-box-tag">
        <span className="fleet-tag-label is-management">
          <img src="/images/icons/k8s.svg" alt="" width={14} height={14} />
          Management cluster
        </span>
        <span className="fleet-sveltos-badge">
          <SveltosLogo size={13} />
          Sveltos
        </span>
      </div>
      <IntentSentence step={step} />
      <YamlPanel step={step} />
    </div>
  );
}

function Connector({ step }: { step: number }) {
  const selected = selectedClusters(step).length;
  const evaluating = step >= Step.Select;
  const text = evaluating
    ? `Deploys to the ${selected} managed clusters matching env=${TARGET_ENV}`
    : `Watching ${visibleClusters(step).length} managed clusters`;

  return (
    <div className="fleet-connector">
      <div className="fleet-connector-line" />
      <div className={`fleet-connector-pill ${evaluating ? "is-active" : ""}`}>{text}</div>
      <div className="fleet-connector-arrow" />
    </div>
  );
}

function ChartChip({ chart, status }: { chart: string; status: ChipStatus }) {
  return (
    <div className={`fleet-chip is-${status}`}>
      <span className="fleet-chip-dot" />
      <span className="fleet-chip-name">{chart}</span>
      <span className="fleet-chip-status">{CHIP_LABEL[status]}</span>
    </div>
  );
}

function ClusterCard({ cluster, step }: { cluster: Cluster; step: number }) {
  const highlighted = isHighlighted(cluster, step);
  const matching = isMatching(cluster, step);
  const classes = [
    "fleet-card",
    highlighted ? "is-highlighted" : "",
    matching ? "is-matching" : "",
    cluster.registersLater ? "is-entering" : "",
  ].join(" ");

  // Clusters that match together flash one after another, like a selector sweeping the fleet.
  const matchOrder = selectedClusters(step).indexOf(cluster);
  const matchDelay = cluster.registersLater ? 0.5 : Math.max(matchOrder, 0) * 0.18;

  return (
    <div className={classes} style={{ "--match-delay": `${matchDelay}s` } as React.CSSProperties}>
      <div className="fleet-card-header">
        <span className="fleet-card-name">{cluster.name}</span>
        <span className="fleet-card-provider">
          <img src="/images/icons/k8s.svg" alt="" width={14} height={14} />
          {cluster.provider}
        </span>
      </div>
      <div className="fleet-label-row">
        <span className={`fleet-label ${highlighted ? "is-matched" : ""}`}>env={cluster.env}</span>
        <span className="fleet-match-pill">&#10003; matched</span>
      </div>
      <div className="fleet-chips">
        {CHARTS.map((chart) => (
          <ChartChip key={chart} chart={chart} status={chipStatus(cluster, chart, step)} />
        ))}
      </div>
    </div>
  );
}

// Reserves the slot of a cluster that has not registered yet, so the grid does not jump.
function EmptySlot() {
  return (
    <div className="fleet-card is-empty">
      <span className="fleet-empty-text">waiting for new clusters</span>
    </div>
  );
}

function StatusBar({ step }: { step: number }) {
  const selected = selectedClusters(step);
  const inSync = selected.filter((cluster) => isInSync(cluster, step)).length;
  const showTally = step >= Step.Deploy;
  const allInSync = inSync === selected.length;

  return (
    <div className="fleet-status">
      <span className="fleet-status-caption" key={step}>
        <span className="fleet-live-dot" />
        {captionFor(step)}
      </span>
      {showTally && (
        <span className={`fleet-status-tally ${allInSync ? "is-ok" : "is-warn"}`}>
          {inSync}/{selected.length} in sync
        </span>
      )}
    </div>
  );
}

// --- Component ---

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return reduced;
}

// The animation only advances while it can be seen: scrolled into view and the tab in front.
function useIsRunning(ref: React.RefObject<HTMLElement>): boolean {
  const [onScreen, setOnScreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(true);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
    observer.observe(element);

    const onVisibilityChange = () => setTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);
    onVisibilityChange();

    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [ref]);

  return onScreen && tabVisible;
}

export function FleetSync() {
  const [step, setStep] = useState<number>(Step.Idle);
  const rootRef = useRef<HTMLDivElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  const running = useIsRunning(rootRef);

  useEffect(() => {
    if (reducedMotion) {
      setStep(STATIC_STEP);
      return;
    }
    if (!running) {
      return;
    }

    const timer = setTimeout(() => {
      setStep(step >= LAST_STEP ? Step.Idle : step + 1);
    }, STEP_DURATION_MS[step]);
    return () => clearTimeout(timer);
  }, [step, reducedMotion, running]);

  return (
    <div
      ref={rootRef}
      className={`fleet-root ${running ? "" : "is-paused"}`}
      role="img"
      aria-label="In the management cluster, a ClusterProfile says: in every cluster labeled env=prod, deploy Cilium and cert-manager. Sveltos deploys them to the matching managed clusters, deploys to a newly registered cluster automatically, and reverts manual drift."
    >
      <style>{STYLES}</style>
      <div className="fleet-glow" aria-hidden="true" />
      <div className="fleet-content" aria-hidden="true">
        <ManagementCluster step={step} />
        <Connector step={step} />
        <div className="fleet-box fleet-box-managed">
          <div className="fleet-box-tag">
            <span className="fleet-tag-label is-managed">Managed clusters</span>
            <span className="fleet-box-sub">EKS · GKE · On-Prem · Civo</span>
          </div>
          <div className="fleet-grid">
            {CLUSTERS.map((cluster) =>
              isVisible(cluster, step) ? (
                <ClusterCard key={cluster.name} cluster={cluster} step={step} />
              ) : (
                <EmptySlot key={cluster.name} />
              )
            )}
          </div>
        </div>
        <StatusBar step={step} />
      </div>
    </div>
  );
}

// --- Styles ---
// Scoped by the fleet- prefix. The site Tailwind config replaces the default colors and
// radii, so the visual does not rely on Tailwind utilities.

const STYLES = `
.fleet-root {
  --fleet-blue: #009FE3;
  --fleet-green: #34d399;
  --fleet-amber: #fbbf24;
  --fleet-red: #f87171;
  --fleet-card-gray: #1c2232;
  --fleet-border: rgba(255, 255, 255, 0.10);
  --fleet-surface: rgba(255, 255, 255, 0.04);
  position: relative;
  width: 100%;
  font-family: "Plus Jakarta Sans", Arial, Helvetica, sans-serif;
  color: #fff;
}
.fleet-glow {
  position: absolute;
  inset: -10% -10% -10% -10%;
  background:
    radial-gradient(ellipse closest-side at 30% 25%, rgba(0, 159, 227, 0.20), transparent),
    radial-gradient(ellipse closest-side at 75% 80%, rgba(110, 84, 148, 0.22), transparent);
  -webkit-mask-image: radial-gradient(ellipse closest-side, #000 55%, transparent 100%);
  mask-image: radial-gradient(ellipse closest-side, #000 55%, transparent 100%);
  pointer-events: none;
}
.fleet-content { position: relative; display: flex; flex-direction: column; }

.fleet-panel {
  background: rgba(8, 14, 40, 0.85);
  border: 1px solid var(--fleet-border);
  border-radius: 8px;
  overflow: hidden;
}
.fleet-panel-header {
  display: flex; align-items: center; gap: 6px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--fleet-border);
  background: rgba(255, 255, 255, 0.03);
}
.fleet-window-dot { width: 8px; height: 8px; border-radius: 50%; background: rgba(255, 255, 255, 0.18); }
.fleet-filename { margin-left: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: rgba(255, 255, 255, 0.55); }
.fleet-yaml {
  margin: 0; padding: 8px 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px; line-height: 1.5;
  background: transparent; color: inherit; overflow: hidden;
}
.fleet-yaml-columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
.fleet-yaml-line {
  padding: 0 14px;
  border-left: 2px solid transparent;
  transition: background 0.4s ease, border-color 0.4s ease;
  white-space: pre;
}
.fleet-yaml-line.is-highlighted { background: rgba(0, 159, 227, 0.14); border-left-color: var(--fleet-blue); }
.fleet-yaml-key { color: #7dd3fc; }
.fleet-yaml-punct { color: rgba(255, 255, 255, 0.45); }
.fleet-yaml-value { color: #fcd34d; }

.fleet-box { border-radius: 10px; padding: 0 12px 10px; }
.fleet-box-mgmt {
  background: rgba(8, 14, 40, 0.85);
  border: 1.5px solid rgba(0, 159, 227, 0.7);
  box-shadow: 0 0 34px rgba(0, 159, 227, 0.16);
}
.fleet-box-managed { background: rgba(255, 255, 255, 0.025); border: 1.5px dashed rgba(255, 255, 255, 0.26); }
.fleet-box-tag {
  display: flex; align-items: center; gap: 10px; min-height: 30px;
  font-size: 11px; font-weight: 700; letter-spacing: 0.09em; text-transform: uppercase;
}
.fleet-tag-label {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 3px 11px; border-radius: 999px; color: #fff;
}
.fleet-tag-label img { display: block; }
.fleet-tag-label.is-management { background: rgba(0, 159, 227, 0.28); border: 1px solid rgba(0, 159, 227, 0.9); box-shadow: 0 0 14px rgba(0, 159, 227, 0.25); }
.fleet-tag-label.is-managed { background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.28); }
.fleet-box-sub { font-weight: 500; letter-spacing: 0; text-transform: none; font-size: 11px; color: rgba(255, 255, 255, 0.55); }
.fleet-sveltos-badge {
  margin-left: auto; display: inline-flex; align-items: center; gap: 6px;
  padding: 3px 10px; border-radius: 999px;
  border: 1px solid rgba(0, 159, 227, 0.6); background: rgba(0, 159, 227, 0.12);
  font-size: 12px; letter-spacing: 0; text-transform: none;
}
.fleet-intent { margin: 0 0 8px; font-size: 15px; line-height: 1.5; color: rgba(255, 255, 255, 0.92); }
.fleet-intent span { border-radius: 3px; white-space: nowrap; transition: background 0.4s ease, box-shadow 0.4s ease; }
.fleet-intent span.is-plain { white-space: normal; }
.fleet-intent span.is-highlighted { background: rgba(0, 159, 227, 0.35); box-shadow: 0 0 0 3px rgba(0, 159, 227, 0.35); }

.fleet-connector { display: flex; flex-direction: column; align-items: center; }
.fleet-connector-line { width: 2px; height: 8px; background: var(--fleet-blue); }
.fleet-connector-pill {
  padding: 4px 12px;
  border: 1px solid var(--fleet-border); border-radius: 999px;
  background: rgba(8, 14, 40, 0.9);
  font-size: 11px; font-weight: 600; color: rgba(255, 255, 255, 0.7);
  transition: border-color 0.4s ease, box-shadow 0.4s ease, color 0.4s ease;
}
.fleet-connector-pill.is-active { border-color: rgba(0, 159, 227, 0.7); box-shadow: 0 0 18px rgba(0, 159, 227, 0.25); color: #fff; }
.fleet-connector-arrow {
  width: 0; height: 0;
  border-left: 6px solid transparent; border-right: 6px solid transparent;
  border-top: 8px solid var(--fleet-blue);
  margin-bottom: 6px;
}

.fleet-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 8px;
}
.fleet-card {
  display: flex; flex-direction: column; gap: 6px;
  padding: 8px 10px;
  background: var(--fleet-card-gray);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  transition: border-color 0.4s ease, background 0.4s ease, opacity 0.4s ease, box-shadow 0.4s ease;
}
.fleet-card.is-highlighted {
  border-color: var(--fleet-blue);
  box-shadow: inset 0 0 0 1px var(--fleet-blue), 0 0 20px rgba(0, 159, 227, 0.18);
}
.fleet-card.is-entering { animation: fleet-enter 0.5s ease-out; }
.fleet-card.is-matching { animation: fleet-match 1.1s ease-out var(--match-delay, 0s); }
.fleet-card.is-entering.is-matching { animation: fleet-enter 0.5s ease-out, fleet-match 1.1s ease-out var(--match-delay, 0s); }
.fleet-card.is-empty {
  align-items: center; justify-content: center;
  border-style: dashed; background: transparent; border-color: rgba(255, 255, 255, 0.2);
  min-height: 72px;
}
.fleet-empty-text { font-size: 10px; color: rgba(255, 255, 255, 0.35); }
.fleet-card-header { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.fleet-card-name { font-size: 12px; font-weight: 700; }
.fleet-card-provider { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; color: rgba(255, 255, 255, 0.55); }
.fleet-card-provider img { display: block; }
.fleet-label-row { display: flex; align-items: center; gap: 6px; }
.fleet-match-pill {
  padding: 1px 6px; border-radius: 999px;
  background: rgba(103, 232, 249, 0.16); border: 1px solid rgba(103, 232, 249, 0.5);
  color: #67e8f9; font-size: 9.5px; font-weight: 700; white-space: nowrap;
  opacity: 0; transform: scale(0.9);
  transition: opacity 0.3s ease, transform 0.3s ease;
}
.fleet-card.is-matching .fleet-match-pill { opacity: 1; transform: none; transition-delay: var(--match-delay, 0s); }
.fleet-label {
  align-self: flex-start;
  padding: 1px 7px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px; color: rgba(255, 255, 255, 0.65);
  transition: all 0.4s ease;
}
.fleet-label.is-matched { color: #fff; background: rgba(0, 159, 227, 0.35); border-color: rgba(0, 159, 227, 0.8); }

.fleet-chips { display: flex; flex-wrap: wrap; gap: 4px; min-height: 22px; }
.fleet-chip {
  display: flex; align-items: center; gap: 6px;
  padding: 3px 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.05);
  font-size: 10px;
  transition: background 0.3s ease, opacity 0.3s ease;
}
.fleet-chip.is-none { opacity: 0; }
.fleet-chip.is-pending { opacity: 0.6; }
.fleet-chip.is-drift { background: rgba(248, 113, 113, 0.18); }
.fleet-chip.is-drift .fleet-chip-name { color: #fca5a5; }
.fleet-chip-dot { width: 6px; height: 6px; border-radius: 50%; background: rgba(255, 255, 255, 0.3); flex-shrink: 0; }
.fleet-chip.is-deploying .fleet-chip-dot { background: var(--fleet-amber); animation: fleet-pulse 1s ease-in-out infinite; }
.fleet-chip.is-ready .fleet-chip-dot { background: var(--fleet-green); }
.fleet-chip.is-drift .fleet-chip-dot { background: var(--fleet-red); animation: fleet-pulse 0.6s ease-in-out infinite; }
.fleet-chip-name { font-weight: 600; }
.fleet-chip-status { display: none; margin-left: auto; color: rgba(255, 255, 255, 0.5); }
.fleet-chip.is-ready .fleet-chip-status { color: var(--fleet-green); }
.fleet-chip.is-deploying .fleet-chip-status { color: var(--fleet-amber); }
.fleet-chip.is-drift .fleet-chip-status { color: var(--fleet-red); }

.fleet-status {
  display: flex; justify-content: space-between; align-items: center; gap: 12px;
  margin-top: 8px; padding: 6px 12px;
  border: 1px solid var(--fleet-border); border-radius: 8px;
  background: var(--fleet-surface);
  font-size: 12px; min-height: 32px;
}
.fleet-status-caption { display: flex; align-items: center; gap: 8px; animation: fleet-fade 0.4s ease-out; }
.fleet-live-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--fleet-blue); animation: fleet-pulse 1.4s ease-in-out infinite; flex-shrink: 0; }
.fleet-status-tally { font-weight: 700; white-space: nowrap; }
.fleet-status-tally.is-ok { color: var(--fleet-green); }
.fleet-status-tally.is-warn { color: var(--fleet-amber); }

@keyframes fleet-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
@keyframes fleet-fade { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: none; } }
@keyframes fleet-match {
  0% { box-shadow: inset 0 0 0 1px var(--fleet-blue), 0 0 0 0 rgba(103, 232, 249, 0.9); }
  100% { box-shadow: inset 0 0 0 1px var(--fleet-blue), 0 0 0 9px rgba(103, 232, 249, 0); }
}
@keyframes fleet-enter { from { opacity: 0; transform: scale(0.94); } to { opacity: 1; transform: none; } }

.fleet-root.is-paused * { animation-play-state: paused; }

@media (prefers-reduced-motion: reduce) {
  .fleet-root *, .fleet-root *::before, .fleet-root *::after { animation: none !important; transition: none !important; }
}
`;
