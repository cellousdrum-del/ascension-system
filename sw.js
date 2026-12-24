var CACHE_NAME = "ascension-system-v8";
// Firebase SDKa bertsioarekin dator helbidean eta ez da aldatzen: bere cache propioa du, app bertsio
// bakoitzean berriro ez deskargatzeko. index.html-ko bertsioa aldatzean, aldatu hau ere.
var SDK_CACHE = "ascension-sdk-12.17.0";
var SDK_BASE = "https://www.gstatic.com/firebasejs/12.17.0/";
var SDK_FILES = ["firebase-app.js", "firebase-auth.js", "firebase-firestore.js"];
var TIMEOUT_MS = 5000;
var APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png"
];

self.addEventListener("install", function(event){
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache){
      return cache.addAll(APP_SHELL);
    })
  );
  // SDKaren deskargak huts egiteak ez du instalazioa galarazten: hurrengo kargan gordeko da.
  event.waitUntil(
    caches.open(SDK_CACHE).then(function(cache){
      return cache.addAll(SDK_FILES.map(function(f){ return SDK_BASE + f; }));
    }).catch(function(){})
  );
});

self.addEventListener("activate", function(event){
  event.waitUntil(
    caches.keys().then(function(names){
      return Promise.all(
        names.filter(function(name){ return name !== CACHE_NAME && name !== SDK_CACHE; })
             .map(function(name){ return caches.delete(name); })
      );
    }).then(function(){ return self.clients.claim(); })
  );
});

function fromCache(req){
  return caches.match(req, {ignoreSearch:true}).then(function(cached){
    if (cached) return cached;
    return req.mode === "navigate" ? caches.match("./index.html") : undefined;
  });
}

self.addEventListener("fetch", function(event){
  var req = event.request;
  if (req.method !== "GET") return;

  if (req.url.indexOf(SDK_BASE) === 0) {
    event.respondWith(
      caches.match(req.url).then(function(cached){
        return cached || fetch(req).then(function(res){
          if (res.ok) {
            var copy = res.clone();
            event.waitUntil(caches.open(SDK_CACHE).then(function(c){ return c.put(req.url, copy); }));
          }
          return res;
        });
      })
    );
    return;
  }

  if (new URL(req.url).origin !== self.location.origin) return;

  var net = fetch(req).then(function(res){
    // Erantzun onak bakarrik gordetzen dira: 404 edo 500 batek ez du kopia ona ordezkatu behar.
    if (res.ok && res.type === "basic") {
      var copy = res.clone();
      event.waitUntil(caches.open(CACHE_NAME).then(function(cache){ return cache.put(req, copy); }));
    }
    return res;
  });
  event.waitUntil(net.then(function(){}, function(){}));
  // Sarea motelegi badoa, gordetako kopia erabili. Kopiarik ez badago, sareari itxaron.
  var slow = new Promise(function(ok){ setTimeout(ok, TIMEOUT_MS); }).then(function(){ return fromCache(req); });
  event.respondWith(
    Promise.race([net, slow]).then(function(res){ return res || net; }).catch(function(){
      return fromCache(req).then(function(cached){ return cached || Response.error(); });
    })
  );
});
