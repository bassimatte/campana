(() => {
  const origin = 'https://bassimatte.github.io';
  const page = /^\/campana\/(?:index\.html)?$/;
  if (location.origin !== origin || !page.test(location.pathname) ||
      ['1', 'yes'].includes(navigator.doNotTrack) || window.doNotTrack === '1' ||
      navigator.globalPrivacyControl === true) return;

  // Only short, allowlisted product events enter this queue. Never replay
  // manual reports, or send an extra event when Umami drains its own queue.
  const earlyActions = [];
  let loading = true;
  window.campanaMonitor = (name, properties) => {
    try {
      if (window.Bassimat) window.Bassimat.track(name, properties);
      else if (loading && earlyActions.length < 20) earlyActions.push([name, properties]);
    } catch { /* Optional reporting must not interrupt playback or Umami. */ }
  };

  function startMonitor(sha) {
    const monitor = 'https://bassimat-monitor.bassi-matteo.workers.dev';
    const script = document.createElement('script');
    script.src = monitor + '/tracker.js';
    script.integrity = 'sha384-wntOrWe2iuwUf20iaCpeFA+UxLAX0MIG2mF+g7c+M9gA5Fnd0wY63SzEzBjQebaY';
    script.crossOrigin = 'anonymous';
    script.referrerPolicy = 'no-referrer';
    script.dataset.project = 'campana';
    script.dataset.version = /^[a-f0-9]{40}$/.test(sha) ? sha.slice(0, 7) : 'unknown';
    script.dataset.endpoint = monitor + '/collect';
    script.onload = script.onerror = () => {
      loading = false;
      for (const action of earlyActions.splice(0)) window.campanaMonitor(...action);
    };
    document.head.appendChild(script);
  }

  const allowedTags = {
    workflow: ['uncaught', 'rejection', 'playback', 'export'],
    stage: ['initial', 'stream', 'start', 'render', 'download'],
    reason: ['network', 'server', 'decode', 'timeout', 'unknown'],
    format: ['wav', 'flac', 'mp3'],
  };
  const maxReports = 12;
  const pending = [];
  let count = 0;
  let send;

  function report(workflow, error, details = {}) {
    try {
      if (count >= maxReports || error?.name === 'AbortError') return;
      count++;
      const tags = { ...details, workflow };
      const exception = error instanceof Error ? error : Error(workflow);
      if (send) send(exception, tags);
      else pending.push([exception, tags]);
    } catch {
      // Monitoring must never interrupt the instrument.
    }
  }

  window.campanaErrors = Object.freeze({ report });
  window.addEventListener('error', event => {
    if (event instanceof ErrorEvent) report('uncaught', event.error);
  });
  window.addEventListener('unhandledrejection', event => report('rejection', event.reason));

  function safeFrame(frame) {
    if (!frame.filename) return null;
    try {
      const url = new URL(frame.filename, location.href);
      const asset = /^\/campana\/browser-audio\/[a-z-]+\.(?:mjs|js)$/;
      if (url.origin !== origin || !(page.test(url.pathname) || asset.test(url.pathname))) return null;
      return { filename: url.pathname, lineno: frame.lineno, colno: frame.colno, in_app: true };
    } catch {
      return null;
    }
  }

  function sanitize(event, release) {
    const exception = event.exception?.values?.[0];
    const tags = {};
    for (const [key, values] of Object.entries(allowedTags)) {
      if (values.includes(event.tags?.[key])) tags[key] = event.tags[key];
    }
    if (!exception || !tags.workflow) return null;

    const type = /^(Type|Range|Syntax|Reference|URI|Eval)?Error$/.test(exception.type)
      ? exception.type : 'Error';
    const frames = (exception.stacktrace?.frames ?? []).map(safeFrame).filter(Boolean);
    return {
      event_id: event.event_id,
      timestamp: event.timestamp,
      platform: 'javascript',
      release,
      environment: 'production',
      tags,
      exception: { values: [{ type, value: tags.workflow, stacktrace: { frames } }] },
    };
  }

  function enableProblemReports(sdk) {
    const row = document.getElementById('problemRow');
    const button = document.getElementById('problemBtn');
    const dialog = document.getElementById('problemDialog');
    const form = document.getElementById('problemForm');
    const input = form.querySelector('textarea');
    const status = form.querySelector('[role=status]');
    const submit = form.querySelector('[type=submit]');
    let pendingId;
    let timer;

    function finish(ok) {
      clearTimeout(timer);
      pendingId = undefined;
      input.readOnly = submit.disabled = false;
      if (ok) form.reset();
      status.textContent = ok ? 'Report sent. Thank you!' : 'Delivery unconfirmed. Please try again.';
    }

    sdk.getClient().on('afterSendEvent', (event, response) => {
      if (pendingId && event.event_id === pendingId) {
        finish(response?.statusCode >= 200 && response.statusCode < 300);
      }
    });
    button.addEventListener('click', () => {
      document.getElementById('settingsModal').classList.remove('open');
      if (!input.value) status.textContent = '';
      dialog.showModal();
    });
    dialog.querySelector('.modal-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => document.getElementById('settingsBtn').focus());
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (submit.disabled) return;
      const message = input.value.trim();
      if (!message) {
        status.textContent = 'Please describe the problem.';
        return;
      }
      input.readOnly = submit.disabled = true;
      status.textContent = 'Sending…';
      timer = setTimeout(() => finish(false), 12000);
      try {
        pendingId = sdk.captureFeedback({ message, source: 'custom' });
        if (!pendingId) finish(false);
      } catch {
        finish(false);
      }
    });
    row.hidden = false;
  }

  async function readConfig() {
    try {
      const response = await fetch('/campana/error-tracking-config.json', {
        cache: 'no-cache', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      });
      if (response.ok) return (await response.json()) || {};
    } catch { /* Monitoring can still run without a revision or a Sentry DSN. */ }
    return {};
  }

  async function startSentry({ dsn, sha }) {
    try {
      const publicDsn = /^https:\/\/[a-f0-9]{32}@o[0-9]+\.ingest(?:\.[a-z0-9-]+)?\.sentry\.io\/[0-9]+$/;
      if (!publicDsn.test(dsn) || !/^[a-f0-9]{40}$/.test(sha)) return;

      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://browser.sentry-cdn.com/9.47.0/bundle.min.js';
        script.integrity = 'sha384-0wH56fOWHBximqW80LEwo5bN/pA5ORjtmBBi3BvuMBWD5i/yjlZw1jG7F7xf7DWh';
        script.crossOrigin = 'anonymous';
        script.referrerPolicy = 'no-referrer';
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
      });

      const sdk = window.Sentry;
      const release = 'campana@' + sha;
      sdk.init({
        dsn, release, environment: 'production',
        defaultIntegrations: false, sendDefaultPii: false, sendClientReports: false,
        transportOptions: { fetchOptions: { referrerPolicy: 'no-referrer', credentials: 'omit' } },
        beforeSend: event => sanitize(event, release),
      });
      send = (error, tags) => sdk.captureException(error, { tags });
      for (const event of pending) send(...event);
      enableProblemReports(sdk);
    } catch {
      // Leave reporting unavailable if the site configuration or SDK fails.
    } finally {
      pending.length = 0;
      if (!send) count = maxReports;
    }
  }

  readConfig().then(config => {
    startSentry(config);
    try { startMonitor(config.sha); } catch { loading = false; earlyActions.length = 0; }
  });
})();
