import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  BackHandler,
  ToastAndroid,
  Animated,
  Easing,
  PermissionsAndroid,
  Platform,
  StatusBar,
  AppState,
  ActivityIndicator,
  View,
  Alert,
  Linking,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import Orientation from 'react-native-orientation-locker';
import KeepAwake from 'react-native-keep-awake';
import { useNavigation } from '@react-navigation/native';
import ImmersiveMode from 'react-native-immersive-mode';

import CustomModal from '../components/CustomModal';

const HOME_URL = 'https://learner.viliyo.com/dashboard';
const MOBILE_TOKEN = '210303120209';

// Pauses every <video> and YouTube iframe (enablejsapi=1) on the page.
const PAUSE_MEDIA_JS = `
  (function() {
    try {
      document.querySelectorAll('video, audio').forEach(function(m) { m.pause(); });
      document.querySelectorAll('iframe[src*="youtube"]').forEach(function(f) {
        f.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }), '*');
      });
    } catch (e) {}
  })();
  true;
`;

// react-pdf / pdf.js (frontend) uses newer JS APIs that older iOS WebKit lacks,
// which makes the PDF fail to render on iPhone only. Polyfill them before the
// page's scripts run.
const IOS_PDF_POLYFILLS_JS = `
  (function() {
    try {
      if (!Promise.withResolvers) {
        Promise.withResolvers = function() {
          var resolve, reject;
          var promise = new Promise(function(res, rej) { resolve = res; reject = rej; });
          return { promise: promise, resolve: resolve, reject: reject };
        };
      }
      if (!Array.prototype.at) {
        Object.defineProperty(Array.prototype, 'at', { configurable: true, writable: true,
          value: function(n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return this[n]; } });
      }
      if (!Object.hasOwn) {
        Object.hasOwn = function(o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
      }
      if (!URL.canParse) {
        URL.canParse = function(u, b) { try { new URL(u, b); return true; } catch (e) { return false; } };
      }
      if (typeof ReadableStream !== 'undefined' && !ReadableStream.prototype[Symbol.asyncIterator]) {
        ReadableStream.prototype[Symbol.asyncIterator] = async function* () {
          var reader = this.getReader();
          try { while (true) { var r = await reader.read(); if (r.done) return; yield r.value; } }
          finally { reader.releaseLock(); }
        };
      }
    } catch (e) {}
  })();
  true;
`;

const isYouTubeEmbed = url => /youtube(-nocookie)?\.com\/embed/.test(url || '');

const Home = () => {
  const navigation = useNavigation();

  const webViewRef = useRef(null);
  const progress = useRef(new Animated.Value(0)).current;
  const scrollTimeoutRef = useRef(null);
  const orientationTimeoutRef = useRef(null);
  const appStateRef = useRef(AppState.currentState);
  const officeLoadTimeoutRef = useRef(null);
  const googleDriveLoadTimeoutRef = useRef(null);
  const webRequestedOrientationRef = useRef(null);

  const [currentUrl, setCurrentUrl] = useState(
    `${HOME_URL}?mobiletoken=${MOBILE_TOKEN}`,
  );
  const [canGoBack, setCanGoBack] = useState(false);
  const [backPressCount, setBackPressCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [isLivePage, setIsLivePage] = useState(false);
  const [isOfficeViewer, setIsOfficeViewer] = useState(false);
  const [officeLoading, setOfficeLoading] = useState(false);
  const [webViewKey, setWebViewKey] = useState(0);
  const [isGoogleDriveAuth, setIsGoogleDriveAuth] = useState(false);
  const [googleDriveLoadAttempts, setGoogleDriveLoadAttempts] = useState(0);
  const [pendingNavigation, setPendingNavigation] = useState(null);

  const [showLeaveModal, setShowLeaveModal] = useState(false);

  const targetUrl = 'https://learnerlive.viliyo.com/live/';

  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', e => {
      if (!isLiveSessionUrl(currentUrl)) {
        return;
      }

      console.log('Blocking iOS back, showing modal');

      e.preventDefault();

      setPendingNavigation(e.data.action);

      setShowLeaveModal(true);
    });

    return unsubscribe;
  }, [navigation, currentUrl]);

  useEffect(() => {
    if (isLivePage) {
      ImmersiveMode.fullLayout(true);
      ImmersiveMode.setBarMode('Full');
    } else {
      ImmersiveMode.setBarMode('Normal');
    }
  }, [isLivePage]);

  useEffect(() => {
  KeepAwake.activate();

  return () => {
    KeepAwake.deactivate();
  };
}, []);

// useEffect(() => {
//   const openLink = url => {
//     if (!url || !url.includes('learner.viliyo.com')) return;
//     console.log('[Deep Link]', url);
//     setCurrentUrl(getFinalUrl(url));
//   };

//   // App band tha aur link se khula
//   Linking.getInitialURL().then(url => openLink(url));

//   // App already chal raha tha
//   const sub = Linking.addEventListener('url', ({ url }) => openLink(url));

//   return () => sub.remove();
// }, []);


useEffect(() => {
  const openLink = url => {
    if (!url || !url.includes('learner.viliyo.com')) return;
    const finalUrl = getFinalUrl(url);
    setCurrentUrl(prev => {
      if (prev === finalUrl) {
        webViewRef.current?.injectJavaScript(
          `window.location.href = ${JSON.stringify(finalUrl)}; true;`,
        );
      }
      return finalUrl;
    });
  };

  Linking.getInitialURL().then(openLink);
  const sub = Linking.addEventListener('url', ({ url }) => openLink(url));
  return () => sub.remove();
}, []);

  const handleConfirmLeave = () => {
    setShowLeaveModal(false);

    // Leaving a live session — drop any web-requested landscape lock.
    webRequestedOrientationRef.current = null;
    // KeepAwake.deactivate();
    Orientation.lockToPortrait();

    if (webViewRef.current && canGoBack) {
      webViewRef.current.goBack();
      return;
    }

    if (pendingNavigation) {
      navigation.dispatch(pendingNavigation);
      setPendingNavigation(null);
    } else {
      navigation.goBack();
    }
  };

  useEffect(() => {
    if (Platform.OS === 'android') {
      PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.CAMERA,
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        // PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE,
      ]);
    }
  }, []);

  useEffect(() => {
    // Auto stop media when this screen loses focus.
    return navigation.addListener('blur', () => {
      webViewRef.current?.injectJavaScript(PAUSE_MEDIA_JS);
    });
  }, [navigation]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextAppState => {
      // Auto stop media when the app leaves the foreground (needed on iOS).
      if (nextAppState === 'background') {
        webViewRef.current?.injectJavaScript(PAUSE_MEDIA_JS);
      }
      if (
        appStateRef.current.match(/inactive|background/) &&
        nextAppState === 'active'
      ) {
        if (isOfficeViewer && webViewRef.current) {
          setTimeout(() => {
            webViewRef.current?.reload();
          }, 100);
        }
      }
      appStateRef.current = nextAppState;
    });

    return () => subscription.remove();
  }, [isOfficeViewer]);

  useEffect(() => {
    return () => {
      if (officeLoadTimeoutRef.current) {
        clearTimeout(officeLoadTimeoutRef.current);
      }
      if (orientationTimeoutRef.current) {
        clearTimeout(orientationTimeoutRef.current);
      }
      if (googleDriveLoadTimeoutRef.current) {
        clearTimeout(googleDriveLoadTimeoutRef.current);
      }
    };
  }, []);

  const handleBackPress = useCallback(() => {
    if (isOfficeViewer && webViewRef.current) {
      webViewRef.current.goBack();
      return true;
    }

    if (canGoBack && webViewRef.current) {
      setShowLeaveModal(true);
      return true;
    }

    if (backPressCount === 0) {
      setBackPressCount(1);
      if (Platform.OS === 'android') {
        ToastAndroid.show('Press back again to exit', ToastAndroid.SHORT);
      }
      setTimeout(() => setBackPressCount(0), 2000);
      return true;
    }
    BackHandler.exitApp();
    return true;
  }, [canGoBack, backPressCount, isOfficeViewer]);

  useEffect(() => {
    const sub = BackHandler.addEventListener(
      'hardwareBackPress',
      handleBackPress,
    );
    return () => sub.remove();
  }, [handleBackPress]);

  useEffect(() => {
    Orientation.lockToPortrait();

    return () => {
      if (orientationTimeoutRef.current) {
        clearTimeout(orientationTimeoutRef.current);
      }

      webRequestedOrientationRef.current = null;
      Orientation.lockToPortrait();
      KeepAwake.activate();
    };
  }, []);

  const getFinalUrl = url => {
    if (url.includes('mobiletoken')) return url;
    if (url.includes('view.officeapps.live.com')) return url;
    if (url.includes('docs.google.com')) return url;
    if (url.includes('drive.google.com')) return url;
    return url.includes('?')
      ? `${url}&mobiletoken=${MOBILE_TOKEN}`
      : `${url}?mobiletoken=${MOBILE_TOKEN}`;
  };

  const applyLandscape = () => {
    // iOS 16+ only force-rotates with an explicit side; lockToLandscape()
    // just allows landscape. Android keeps the either-direction lock.
    if (Platform.OS === 'ios') {
      Orientation.lockToLandscapeLeft();
    } else {
      Orientation.lockToLandscape();
    }
  };

  const sendOrientationAck = mode => {
    webViewRef.current?.injectJavaScript(
      `window.dispatchEvent(new CustomEvent('native-orientation',{detail:{type:'orientation:ack',mode:'${mode}',supported:true}}));true;`,
    );
  };

  const handleOrientation = url => {
    if (!url) return;

    setIsLivePage(url.includes('/live/'));

    if (orientationTimeoutRef.current) {
      clearTimeout(orientationTimeoutRef.current);
    }

    orientationTimeoutRef.current = setTimeout(() => {
      // If the web app has requested a specific orientation, honor it.
      if (webRequestedOrientationRef.current === 'landscape') {
        console.log(
          '[Orientation] Web-requested landscape — keeping landscape',
        );
        applyLandscape();
        return;
      }

      if (webRequestedOrientationRef.current === 'portrait') {
        console.log('[Orientation] Web-requested portrait — keeping portrait');
        Orientation.lockToPortrait();
        return;
      }

      console.log('[Orientation] Default — locking to portrait for:', url);
      // KeepAwake.deactivate();
      Orientation.lockToPortrait();
    }, 200);
  };

  const onLoadProgress = ({ nativeEvent }) => {
    const value = nativeEvent.progress;

    if (!isGoogleDriveAuth) {
      setIsLoading(value < 1);
    }

    if (isOfficeViewer && value >= 0.8) {
      setOfficeLoading(false);
      if (officeLoadTimeoutRef.current) {
        clearTimeout(officeLoadTimeoutRef.current);
      }
    }

    Animated.timing(progress, {
      toValue: value,
      duration: 100,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start();
  };

  const onRefresh = () => {
    setRefreshing(true);
    webViewRef.current?.reload();
    setTimeout(() => setRefreshing(false), 2000);
  };

  const isOfficeUrl = url => {
    return (
      url.includes('view.officeapps.live.com') ||
      url.includes('officeapps.live.com') ||
      url.includes('powerpoint.officeapps.live.com')
    );
  };

  const isPdfUrl = url => /\.pdf($|[?#])/i.test(url || '');

  const isGoogleFormUrl = url => {
    return url.includes('docs.google.com/forms');
  };

  const isGoogleDriveAuthUrl = url => {
    return (
      url.includes('drive.google.com/auth_warmup') ||
      url.includes('accounts.google.com') ||
      (url.includes('drive.google.com') && url.includes('auth'))
    );
  };

  const isGoogleDriveViewerUrl = url => {
    return (
      url.includes('docs.google.com/viewer') ||
      (url.includes('drive.google.com') && url.includes('viewer'))
    );
  };

  const isUnauthorizedUrl = url => !!url && url.includes('/unauthorized');

  const handleShouldStartLoad = request => {
    let url = request.url;
    console.log('[Should Start Load]', url);

    // Unauthorized page -> use the dashboard URL instead.
    if (isUnauthorizedUrl(url)) {
      console.log('[Unauthorized] Redirecting to', HOME_URL);
      setCurrentUrl(`${HOME_URL}?mobiletoken=${MOBILE_TOKEN}`);
      return false;
    }

    if (url.startsWith('tel:')) {
      console.log('[TEL detected]', url);

      const phoneNumber = url.split('?')[0];

      Linking.openURL(phoneNumber).catch(err => {
        console.error('Failed to open dialer:', err);
        Alert.alert('Error', 'Unable to open dialer');
      });

      return false;
    }

    if (url.startsWith('mailto:')) {
      console.log('[MAILTO detected]', url);

      Linking.openURL(url).catch(err => {
        console.error('Failed to open mail app:', err);
        Alert.alert('Error', 'No mail app is set up on this device');
      });

      return false;
    }

    if (url.startsWith('about:blank')) return true;

    // PDFs: open through the Google Docs viewer on iOS (it renders reliably
    // in the WebView, same as Android). Skip if already inside the viewer.
    if (
      Platform.OS === 'ios' &&
      request.isTopFrame !== false &&
      isPdfUrl(url) &&
      !isGoogleDriveViewerUrl(url)
    ) {
      const viewerUrl = `https://docs.google.com/viewer?embedded=true&url=${encodeURIComponent(
        url,
      )}`;
      console.log('[iOS] Opening PDF in Google viewer', viewerUrl);
      setCurrentUrl(viewerUrl);
      return false;
    }
    if (isPdfUrl(url) || isGoogleDriveViewerUrl(url)) return true;

    // Let YouTube embeds (youtube.com / youtube-nocookie.com) load inside the
    // page's iframe. Without this the URL gets a mobiletoken appended and the
    // whole WebView is navigated to it, so the video never plays in the page.
    if (isYouTubeEmbed(url)) return true;

    if (Platform.OS === 'ios' && isGoogleDriveAuthUrl(url)) {
      console.log('[iOS] Google Drive auth detected, handling...');
      setIsGoogleDriveAuth(true);
      setIsLoading(true);

      if (googleDriveLoadTimeoutRef.current) {
        clearTimeout(googleDriveLoadTimeoutRef.current);
      }

      googleDriveLoadTimeoutRef.current = setTimeout(() => {
        setIsLoading(false);
        setIsGoogleDriveAuth(false);
      }, 100);

      return true;
    }

    if (isOfficeViewer && !isOfficeUrl(url)) {
      console.log('[Navigating away from Office viewer]');
      setIsOfficeViewer(false);
      setOfficeLoading(false);
      return true;
    }

    if (isOfficeUrl(url)) {
      console.log('[Office URL Detected]', url);
      setIsOfficeViewer(true);
      setOfficeLoading(true);

      officeLoadTimeoutRef.current = setTimeout(() => {
        setOfficeLoading(false);
      }, 1000);

      return true;
    }

    if (
      url.includes('/boards/') ||
      url.includes('/video/') ||
      isYouTubeEmbed(url) ||
      url.includes('docs.google.com/forms')
    ) {
      return true;
    }

    if (
      !url.includes('mobiletoken') &&
      !isOfficeUrl(url) &&
      !isGoogleFormUrl(url) &&
      !isGoogleDriveAuthUrl(url)
    ) {
      const urlWithToken = getFinalUrl(url);

      if (urlWithToken !== url) {
        console.log('[URL Modified with token]', urlWithToken);
        setCurrentUrl(urlWithToken);
        return false;
      }
    }

    return true;
  };

  const getInjectedJavaScript = () => {
    const officeFixScript = `
      (function() {
        // Handle Google Drive viewer issues on iOS
        if (window.location.href.includes('docs.google.com/viewer') || 
            window.location.href.includes('drive.google.com')) {
          
          console.log('[JS] Google Drive viewer detected');
          
          // Force viewport for better display
          var meta = document.querySelector('meta[name=viewport]');
          if (meta) {
            meta.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=5.0, user-scalable=yes, viewport-fit=cover');
          }
          
          // Check if the viewer is loaded properly
          function checkViewerLoaded() {
            var viewer = document.querySelector('#viewer');
            var iframe = document.querySelector('iframe');
            var docViewer = document.querySelector('.doc-viewer');
            var pdfViewer = document.querySelector('.pdf-viewer');
            
            if (viewer && viewer.clientHeight > 0) {
              console.log('[JS] Google viewer loaded (viewer element)');
              window.ReactNativeWebView.postMessage('googleViewerLoaded');
              return true;
            }
            if (iframe && iframe.contentWindow && iframe.clientHeight > 0) {
              console.log('[JS] Google viewer loaded (iframe)');
              window.ReactNativeWebView.postMessage('googleViewerLoaded');
              return true;
            }
            if (docViewer && docViewer.clientHeight > 0) {
              console.log('[JS] Google viewer loaded (doc-viewer)');
              window.ReactNativeWebView.postMessage('googleViewerLoaded');
              return true;
            }
            if (pdfViewer && pdfViewer.clientHeight > 0) {
              console.log('[JS] Google viewer loaded (pdf-viewer)');
              window.ReactNativeWebView.postMessage('googleViewerLoaded');
              return true;
            }
            return false;
          }
          
          // Check every 500ms if viewer is loaded
          var checkCount = 0;
          var checkInterval = setInterval(function() {
            checkCount++;
            if (checkViewerLoaded()) {
              clearInterval(checkInterval);
            } else if (checkCount > 20) {
              // After 10 seconds, stop checking
              console.log('[JS] Google viewer load timeout');
              clearInterval(checkInterval);
              window.ReactNativeWebView.postMessage('googleViewerTimeout');
            }
          }, 500);
          
          // Also listen for load events
          window.addEventListener('load', function() {
            console.log('[JS] Window load event fired');
            setTimeout(function() {
              checkViewerLoaded();
            }, 1000);
          });
          
          // Fix for auth warmup issues
          if (window.location.href.includes('auth_warmup')) {
            console.log('[JS] Auth warmup detected, attempting to reload');
            setTimeout(function() {
              window.location.reload();
            }, 1000);
          }
        }
        
        // Handle Google Forms for better landscape display
        if (window.location.href.includes('docs.google.com/forms')) {
          var meta = document.querySelector('meta[name=viewport]');
          if (meta) {
            meta.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=5.0, user-scalable=yes, viewport-fit=cover');
          } else {
            var newMeta = document.createElement('meta');
            newMeta.name = 'viewport';
            newMeta.content = 'width=device-width, initial-scale=1.0, maximum-scale=5.0, user-scalable=yes, viewport-fit=cover';
            document.head.appendChild(newMeta);
          }
          
          var style = document.createElement('style');
          style.innerHTML = '.freebirdFormviewerViewFormCard { max-width: 100% !important; width: 100% !important; margin: 0 !important; } .freebirdFormviewerViewHeaderHeader { padding: 10px !important; } .freebirdFormviewerViewItemsItemItem { width: 100% !important; }';
          document.head.appendChild(style);
        }
        
        // Handle YouTube embeds
        if (window.location.href.includes('youtube.com/embed')) {
          var youtubeStyle = document.createElement('style');
          youtubeStyle.innerHTML = 'body { margin: 0; padding: 0; } iframe { width: 100% !important; height: 100% !important; position: absolute; top: 0; left: 0; }';
          document.head.appendChild(youtubeStyle);
        }
        
        // Function to check if Office viewer is loaded
        function checkOfficeViewerLoaded() {
          var iframe = document.querySelector('iframe');
          var contentDiv = document.querySelector('#WACFrame');
          var viewer = document.querySelector('.WACViewer');
          
          if (iframe && iframe.contentWindow) {
            window.ReactNativeWebView.postMessage('officeViewerLoaded');
            return true;
          }
          if (contentDiv && contentDiv.clientHeight > 0) {
            window.ReactNativeWebView.postMessage('officeViewerLoaded');
            return true;
          }
          if (viewer && viewer.clientHeight > 0) {
            window.ReactNativeWebView.postMessage('officeViewerLoaded');
            return true;
          }
          return false;
        }
        
        // Fix for iOS WebView with Office documents
        if (window.location.href.includes('view.officeapps.live.com')) {
          setTimeout(function() {
            var frames = document.querySelectorAll('iframe');
            frames.forEach(function(frame) {
              frame.style.width = '100%';
              frame.style.height = '100%';
              frame.style.position = 'absolute';
              frame.style.top = '0';
              frame.style.left = '0';
              frame.style.display = 'block';
              frame.style.visibility = 'visible';
              frame.style.opacity = '1';
            });
            
            var meta = document.querySelector('meta[name=viewport]');
            if (meta) {
              meta.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=5.0, user-scalable=yes');
            }
            
            window.dispatchEvent(new Event('resize'));
            
            var checkInterval = setInterval(function() {
              if (checkOfficeViewerLoaded()) {
                clearInterval(checkInterval);
              }
            }, 500);
            
            setTimeout(function() {
              clearInterval(checkInterval);
              window.ReactNativeWebView.postMessage('officeViewerTimeout');
            }, 10000);
            
          }, 500);
        }
        
        // Disable context menu
        document.addEventListener('contextmenu', function(e) { e.preventDefault(); });
        
        var style = document.createElement('style');
        style.innerHTML = '* { -webkit-user-select: none !important; user-select: none !important; } iframe { display: block !important; visibility: visible !important; }';
        document.head.appendChild(style);
      })();
      true;
    `;

    const scrollMonitorScript = `
      (function () {
        if (window.__scrollMonitorInjected) return true;
        window.__scrollMonitorInjected = true;
        let timeout;
        function triggerScroll() { 
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage('userScrolled');
          }
        }
        window.addEventListener('scroll', function () {
          clearTimeout(timeout);
          timeout = setTimeout(triggerScroll, 100);
        }, true);
      })();
      true;
    `;

    const autoPlayVideoJS = `
      (function() {
        const videos = document.querySelectorAll('video, iframe[src*="youtube.com/embed"], iframe[src*="youtube-nocookie.com/embed"]');
        videos.forEach(video => {
          try {
            if(video.tagName === 'VIDEO') {
              video.setAttribute('playsinline', '');
              video.play().catch(e => console.log('Video play error', e));
            } else if(video.tagName === 'IFRAME') {
              const src = video.src;
              if(!src.includes('autoplay=1')) {
                video.src = src.includes('autoplay=')
                  ? src.replace('autoplay=0', 'autoplay=1')
                  : src + (src.includes('?') ? '&' : '?') + 'autoplay=1&playsinline=1';
              }
            }
          } catch(e) {}
        });
      })();
      true;
    `;

    return officeFixScript + scrollMonitorScript + autoPlayVideoJS;
  };

  const smoothScrollToTop = `
    (function() {
      const duration = 5000;
      const interval = 15;
      const totalSteps = duration / interval;
      let step = 0;
      const start = document.documentElement.scrollTop;
      const scrollStep = start / totalSteps;
      const scrollInterval = setInterval(() => {
        if (step < totalSteps) {
          document.documentElement.scrollTop -= scrollStep;
          step++;
        } else {
          document.documentElement.scrollTop = 0;
          clearInterval(scrollInterval);
        }
      }, interval);
    })();
    true;
  `;

  const handleMessage = event => {
    const data = event.nativeEvent.data;
    console.log('[Message from WebView]', data);

    // --- JSON messages from the web app (e.g. orientation:lock) ---
    let parsed = null;
    if (typeof data === 'string' && data.trim().startsWith('{')) {
      try {
        parsed = JSON.parse(data);
      } catch {
        parsed = null;
      }
    }

    if (parsed) {
      if (parsed.type === 'orientation:lock') {
        const mode = parsed.mode;

        if (orientationTimeoutRef.current) {
          clearTimeout(orientationTimeoutRef.current);
        }

        if (mode === 'landscape') {
          console.log('[Orientation] Web requested LANDSCAPE');
          webRequestedOrientationRef.current = 'landscape';
          KeepAwake.activate();
          applyLandscape();
          sendOrientationAck('landscape');
        } else if (mode === 'portrait') {
          console.log('[Orientation] Web requested PORTRAIT');
          webRequestedOrientationRef.current = 'portrait';
          Orientation.lockToPortrait();
          sendOrientationAck('portrait');
        } else if (mode === 'unlock') {
          console.log('[Orientation] Web requested UNLOCK');
          webRequestedOrientationRef.current = null;
          // KeepAwake.deactivate();
          Orientation.lockToPortrait(); // fall back to app default
        }
        return;
      }

      if (parsed.type === 'orientation:unlock') {
        console.log('[Orientation] Web requested UNLOCK');
        if (orientationTimeoutRef.current) {
          clearTimeout(orientationTimeoutRef.current);
        }
        webRequestedOrientationRef.current = null;
        // KeepAwake.deactivate();
        Orientation.lockToPortrait(); // app default
        return;
      }

      // Unknown JSON type — ignore or handle below
      return;
    }

    // --- Existing plain-string messages ---
    if (data === 'officeViewerLoaded') {
      console.log('[Office viewer loaded successfully]');
      setOfficeLoading(false);
      if (officeLoadTimeoutRef.current) {
        clearTimeout(officeLoadTimeoutRef.current);
      }
    } else if (data === 'officeViewerTimeout') {
      console.log('[Office viewer loading timeout]');
      setOfficeLoading(false);
    } else if (data === 'googleViewerLoaded') {
      console.log('[Google viewer loaded successfully]');
      setIsLoading(false);
      setIsGoogleDriveAuth(false);
      if (googleDriveLoadTimeoutRef.current) {
        clearTimeout(googleDriveLoadTimeoutRef.current);
      }
    } else if (data === 'googleViewerTimeout') {
      console.log('[Google viewer timeout]');
      setIsLoading(false);
      setIsGoogleDriveAuth(false);
      if (googleDriveLoadTimeoutRef.current) {
        clearTimeout(googleDriveLoadTimeoutRef.current);
      }
    } else if (data === 'userScrolled') {
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
      scrollTimeoutRef.current = setTimeout(() => {
        webViewRef.current?.injectJavaScript(smoothScrollToTop);
      }, 15000);
    }
  };

  const handleNavigationStateChange = navState => {
    console.log('[Navigation State]', navState.url);

    // Server redirects / SPA route changes don't go through
    // onShouldStartLoadWithRequest, so catch /unauthorized here too.
    if (isUnauthorizedUrl(navState.url)) {
      const homeUrl = `${HOME_URL}?mobiletoken=${MOBILE_TOKEN}`;
      console.log('[Unauthorized] (nav state) Redirecting to', homeUrl);
      setCurrentUrl(homeUrl);
      // State may already equal homeUrl (no re-render), so navigate directly.
      webViewRef.current?.injectJavaScript(
        `window.location.replace(${JSON.stringify(homeUrl)}); true;`,
      );
      return;
    }

    setCanGoBack(navState.canGoBack);
    setCurrentUrl(navState.url);

    const isOffice = isOfficeUrl(navState.url);
    if (isOffice !== isOfficeViewer) {
      setIsOfficeViewer(isOffice);
      if (isOffice) {
        setOfficeLoading(true);
      }
    }

    if (
      !navState.url.includes('drive.google.com') &&
      !navState.url.includes('docs.google.com')
    ) {
      if (isGoogleDriveAuth) {
        console.log('[Navigation] Exiting Google Drive, resetting auth state');
        setIsGoogleDriveAuth(false);
        setIsLoading(false);
      }
    }

    if (isGoogleDriveViewerUrl(navState.url) && isGoogleDriveAuth) {
      console.log('[Navigation] Reached Google Drive viewer, hiding loader');
      setIsGoogleDriveAuth(false);
      setIsLoading(false);
      if (googleDriveLoadTimeoutRef.current) {
        clearTimeout(googleDriveLoadTimeoutRef.current);
      }
    }

    handleOrientation(navState.url);
  };

  useEffect(() => {
    const backAction = () => {
      if (isLiveSessionUrl(currentUrl)) {
        setShowLeaveModal(true);
        return true;
      }

      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }

      return false;
    };

    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      backAction,
    );

    return () => backHandler.remove();
  }, [currentUrl, canGoBack]);

  const isLiveSessionUrl = url => {
    return url?.includes('/live');
  };

  const handleLoadEnd = syntheticEvent => {
    console.log('[WebView Load End]', syntheticEvent?.nativeEvent?.url);

    setIsLoading(false);
    setOfficeLoading(false);

    if (isGoogleDriveAuth) {
      console.log('[Load End] Google Drive auth load ended');

      setTimeout(() => {
        setIsGoogleDriveAuth(false);
        setIsLoading(false);
      }, 1000);
    }

    if (officeLoadTimeoutRef.current) {
      clearTimeout(officeLoadTimeoutRef.current);
    }
    if (googleDriveLoadTimeoutRef.current) {
      clearTimeout(googleDriveLoadTimeoutRef.current);
    }
  };

  const handleLoadStart = syntheticEvent => {
    console.log('[WebView Load Start]', syntheticEvent?.nativeEvent?.url);
  };

  const handleError = syntheticEvent => {
    const { nativeEvent } = syntheticEvent;
    console.error('[WebView Error]', nativeEvent?.url, nativeEvent);

    // iOS reports PDFs/downloads as WebKitErrorDomain 102 ("Frame load
    // interrupted"). It isn't a real failure, so skip the error screen.
    if (
      Platform.OS === 'ios' &&
      (nativeEvent?.code === 102 || nativeEvent?.code === -999)
    ) {
      syntheticEvent.preventDefault?.();
      setOfficeLoading(false);
      setIsLoading(false);
      return;
    }
    setOfficeLoading(false);
    setIsLoading(false);

    if (isGoogleDriveAuth) {
      console.log('[Error] Resetting Google Drive auth state');
      setIsGoogleDriveAuth(false);
    }

    if (googleDriveLoadTimeoutRef.current) {
      clearTimeout(googleDriveLoadTimeoutRef.current);
    }
  };

  const shouldShowLoader = () => {
    return isLoading || officeLoading || isGoogleDriveAuth;
  };

  return (
    <>
      <StatusBar
        hidden={isLivePage}
        translucent={!isLivePage}
       backgroundColor="#080707"
       barStyle="light-content"
        
      />
      <SafeAreaView
        style={[
          styles.container,
          isLivePage && Platform.OS === 'ios'
            ? styles.iosLiveContainer
            : styles.container,
        ]}
        edges={isLivePage ? [] : ['top', 'left', 'right', 'bottom']}
      >
        {shouldShowLoader() && (
          <View style={styles.loaderContainer}>
            <ActivityIndicator size="large" color="#dfe6ec" />
          </View>
        )}

        {isLoading && !isOfficeViewer && !isGoogleDriveAuth && (
          <Animated.View
            style={[
              styles.progressBar,
              {
                width: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: ['0%', '100%'],
                }),
              },
            ]}
          />
        )}

        <WebView
          key={webViewKey}
          ref={webViewRef}
          style={{ flex: 1, backgroundColor: '#1b1b1b' }}

          source={{
            uri: currentUrl,
            // YouTube embeds opened as a top-level page need a Referer,
            // otherwise iOS shows "Error 153" (player configuration error).
            headers: currentUrl.includes('youtube')
              ? { Referer: 'https://learner.viliyo.com/dashboard' }
              //https://lt-learner.viliyo.com/learner/dashboard
              : undefined,
          }}
          javaScriptEnabled={true}
          domStorageEnabled={true}
          startInLoadingState={false}
          allowsInlineMediaPlayback={true}
          mediaPlaybackRequiresUserAction={false}
          originWhitelist={['*']}
        injectedJavaScriptBeforeContentLoaded={`
        ${Platform.OS === 'ios' ? IOS_PDF_POLYFILLS_JS : ''}
        window.isNativeApp = true;true;`}
          injectedJavaScript={getInjectedJavaScript()}
          onShouldStartLoadWithRequest={handleShouldStartLoad}
          onNavigationStateChange={handleNavigationStateChange}
          onMessage={handleMessage}
          onLoadProgress={onLoadProgress}
          onLoadStart={handleLoadStart}
          // iOS: a PDF served as an attachment (Content-Disposition) or with a
          // non-.pdf URL is reported as a download instead of being rendered.
          onFileDownload={({ nativeEvent }) => {
            const downloadUrl = nativeEvent?.downloadUrl;
            console.log('[iOS] File download', downloadUrl);
            if (downloadUrl) {
              Linking.openURL(downloadUrl).catch(() =>
                Alert.alert('Error', 'Unable to open this file'),
              );
            }
          }}
          onLoadEnd={handleLoadEnd}
          onError={handleError}
          onHttpError={syntheticEvent => {
            const { nativeEvent } = syntheticEvent;
            console.error(
              '[HTTP Error]',
              nativeEvent.statusCode,
              nativeEvent.url,
            );
            setOfficeLoading(false);
            if (isGoogleDriveAuth) {
              setIsGoogleDriveAuth(false);
              setIsLoading(false);
            }
          }}
          pullToRefreshEnabled={Platform.OS === 'android'}
          onRefresh={onRefresh}
          refreshing={refreshing}
          cacheEnabled={true}
          incognito={false}
          allowsBackForwardNavigationGestures={true}
          automaticallyAdjustContentInsets={true}
          contentInsetAdjustmentBehavior="automatic"
          userAgent={
            Platform.OS === 'ios'
              ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Mobile/15E148 Safari/604.1'
              : undefined
          }
        />
      </SafeAreaView>

      <CustomModal
        visible={showLeaveModal}
        title="Leave Session"
        message="Are you sure you want to leave this session?"
        onConfirm={handleConfirmLeave}
        onCancel={() => setShowLeaveModal(false)}
      />
    </>
  );
};

export default Home;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1b1b1b',
  },
  iosLiveContainer: {
    flex: 1,
    // backgroundColor: '#080707',
    // paddingBottom: 20,
  },
  progressBar: {
    height: 3,
    backgroundColor: '#2196F3',
    position: 'absolute',
    top: 0,
    zIndex: 999,
  },
  loaderContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
    zIndex: 1000,
  },
});
