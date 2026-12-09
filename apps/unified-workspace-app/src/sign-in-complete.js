// Token Handler returns every sign-in here. A hidden frame or the Connect popup reports back to the workspace; after the
// core sign-in the page starts the redirect chain, and in a chain it goes on to the next tenant. Plain script, so the
// URLs and storage keys repeat the ones in src/app/tokenHandler.ts and src/app/tenantConnections.ts.
(function () {
  var CHAIN_KEY = 'adsp-tenant-sign-in';
  var MODE_KEY = 'adsp-tenant-sign-in-mode';
  var MODES = ['frames', 'redirects'];
  var TOKEN_HANDLER_PATH = '/token-handler/v1/multi-tenant';
  var CLIENT_PATH = TOKEN_HANDLER_PATH + '/clients/unified-workspace';
  var RETRIED_ERRORS = ['membership_unavailable'];

  function report(win, error) {
    var target = win.opener || win.parent;
    target.postMessage({ type: 'adsp-sign-in', error: error }, win.location.origin);
    if (win.opener) win.close();
  }

  // Records the current tenant's result and returns the next sign-in URL, or null when the chain is done.
  function advance(chain, error) {
    var tenantId = chain.current.tenantId;
    if (RETRIED_ERRORS.indexOf(error) >= 0 && !chain.retried[tenantId]) {
      chain.retried[tenantId] = true;
      return chain.current.url;
    }
    chain.results[tenantId] = error;
    chain.current = chain.queue.shift() || null;
    if (!chain.current) chain.finishedAt = Date.now();
    return chain.current && chain.current.url;
  }

  // Shows which tenant is next and how far along the chain is, on the page the browser keeps showing until it moves on.
  function showProgress(win, chain) {
    var done = Object.keys(chain.results).length;
    var el = function (id) {
      return win.document.getElementById(id);
    };
    el('title').textContent = 'Connecting your tenants';
    el('status').textContent = 'Signing in to ' + chain.current.name;
    el('count').textContent = done + 1 + ' of ' + chain.total;
    el('progress').style.width = Math.round((done / chain.total) * 100) + '%';
  }

  function getJson(win, url) {
    return win.fetch(url).then(function (res) {
      if (!res.ok) throw new Error('HTTP error from ' + url);
      return res.json();
    });
  }

  function signInUrl(win, tenantId) {
    return (
      CLIENT_PATH +
      '/auth?tenant=' +
      encodeURIComponent(tenantId) +
      '&callbackUrl=' +
      encodeURIComponent(win.location.origin + CLIENT_PATH + '/callback')
    );
  }

  // Resolves the first sign-in of a new chain, or '/' when there's nothing to connect or the workspace should do it.
  function startChain(win, storage) {
    var saved = win.localStorage.getItem(MODE_KEY);
    return getJson(win, '/api/session')
      .then(function (session) {
        var mode = MODES.indexOf(saved) >= 0 ? saved : session.tenantSignIn || 'redirects';
        if (mode !== 'redirects') return null;
        return Promise.all([getJson(win, '/api/tenants?pageSize=1000'), getJson(win, TOKEN_HANDLER_PATH + '/session')]);
      })
      .then(function (found) {
        if (!found) return '/';
        var signedIn = found[1].tenants.map(function (tenant) {
          return tenant.tenantId;
        });
        var entries = (found[0].tenants || [])
          .filter(function (tenant) {
            return tenant.roles && signedIn.indexOf(tenant.id) < 0;
          })
          .map(function (tenant) {
            return { tenantId: tenant.id, name: tenant.name, url: signInUrl(win, tenant.id) };
          });
        if (!entries.length) return '/';

        var chain = {
          current: entries[0],
          queue: entries.slice(1),
          results: {},
          retried: {},
          total: entries.length,
          startedAt: Date.now(),
        };
        storage.setItem(CHAIN_KEY, JSON.stringify(chain));
        showProgress(win, chain);
        return chain.current.url;
      })
      .catch(function () {
        return '/';
      })
      .then(function (next) {
        win.location.replace(next);
      });
  }

  function complete(win, storage) {
    var error = new URLSearchParams(win.location.search).get('error');
    if (win.opener || win.parent !== win) {
      report(win, error);
      return;
    }

    var chain = JSON.parse(storage.getItem(CHAIN_KEY) || 'null');
    if (!chain || !chain.current) {
      if (error) {
        win.location.replace('/?auth_error=' + encodeURIComponent(error));
        return;
      }
      // The core sign-in: connecting starts here, so the workspace doesn't load and show before the chain.
      return startChain(win, storage);
    }

    var next = advance(chain, error);
    storage.setItem(CHAIN_KEY, JSON.stringify(chain));
    if (next) showProgress(win, chain);
    win.location.replace(next || '/');
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { complete: complete };
  } else {
    complete(window, window.sessionStorage);
  }
})();
