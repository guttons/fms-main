import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cacheTailLogoUrl,
  extractAirlineCodes,
  getCachedTailLogoUrl,
  getFallbackTailLogoUrls,
  getPrimaryTailLogoUrl,
  loadWingsuitIndex,
  WINGSUIT_TAIL_BASE,
} from '../services/airlineTailLogoService';

export interface AirlineTailLogoProps {
  flightNumber?: string;
  code?: string;
  icaoCode?: string;
  airlineName?: string;
  alt?: string;
  ariaHidden?: boolean;
  className?: string;
  wrapperClassName?: string;
  fallback?: React.ReactNode;
  loading?: 'lazy' | 'eager';
}

interface LogoState {
  currentUrl: string | null;
  fallbacks: string[] | null;
  fallbackIdx: number;
  exhausted: boolean;
}

const INITIAL_EXHAUSTED: LogoState = {
  currentUrl: null,
  fallbacks: [],
  fallbackIdx: 0,
  exhausted: true,
};

export const AirlineTailLogo: React.FC<AirlineTailLogoProps> = React.memo(
  ({
    flightNumber,
    code,
    icaoCode,
    airlineName,
    alt,
    ariaHidden = false,
    className,
    wrapperClassName,
    fallback = null,
    loading,
  }) => {
    const info = useMemo(
      () => extractAirlineCodes({ flightNumber, code, icaoCode, airlineName }),
      [flightNumber, code, icaoCode, airlineName]
    );

    const activeKeyRef = useRef(info.cacheKey);
    activeKeyRef.current = info.cacheKey;

    const [state, setState] = useState<LogoState>(() => {
      if (!info.cacheKey) return INITIAL_EXHAUSTED;
      const cached = getCachedTailLogoUrl(info.cacheKey);
      if (typeof cached === 'string') {
        return { currentUrl: cached, fallbacks: null, fallbackIdx: 0, exhausted: false };
      }
      if (cached === null) return INITIAL_EXHAUSTED;
      const primary = getPrimaryTailLogoUrl(info);
      if (primary) {
        return { currentUrl: primary, fallbacks: null, fallbackIdx: 0, exhausted: false };
      }
      return { currentUrl: null, fallbacks: null, fallbackIdx: 0, exhausted: false };
    });

    useEffect(() => {
      let cancelled = false;

      if (!info.cacheKey) {
        setState(INITIAL_EXHAUSTED);
        return;
      }

      const cached = getCachedTailLogoUrl(info.cacheKey);
      if (typeof cached === 'string') {
        setState({ currentUrl: cached, fallbacks: null, fallbackIdx: 0, exhausted: false });
        return;
      }
      if (cached === null) {
        setState(INITIAL_EXHAUSTED);
        return;
      }

      const primary = getPrimaryTailLogoUrl(info);
      if (primary) {
        setState({ currentUrl: primary, fallbacks: null, fallbackIdx: 0, exhausted: false });
        return;
      }

      // No primary FIS URL (e.g. 3-letter ICAO callsign or airline name only): resolve fallbacks directly.
      setState({ currentUrl: null, fallbacks: null, fallbackIdx: 0, exhausted: false });
      loadWingsuitIndex().then((index) => {
        if (cancelled) return;
        const urls = getFallbackTailLogoUrls(info, index);
        if (urls.length > 0) {
          setState({ currentUrl: urls[0], fallbacks: urls, fallbackIdx: 0, exhausted: false });
        } else {
          cacheTailLogoUrl(info.cacheKey, null);
          setState(INITIAL_EXHAUSTED);
        }
      });

      return () => {
        cancelled = true;
      };
    }, [info]);

    const handleError = useCallback(() => {
      const keyAtCall = info.cacheKey;
      const failedUrl = state.currentUrl;

      if (state.fallbacks === null) {
        loadWingsuitIndex().then((index) => {
          if (activeKeyRef.current !== keyAtCall) return;
          const urls = getFallbackTailLogoUrls(info, index).filter((u) => u !== failedUrl);
          if (urls.length > 0) {
            setState({ currentUrl: urls[0], fallbacks: urls, fallbackIdx: 0, exhausted: false });
          } else {
            cacheTailLogoUrl(keyAtCall, null);
            setState(INITIAL_EXHAUSTED);
          }
        });
        return;
      }

      const nextIdx = state.fallbackIdx + 1;
      if (nextIdx < state.fallbacks.length) {
        setState({
          currentUrl: state.fallbacks[nextIdx],
          fallbacks: state.fallbacks,
          fallbackIdx: nextIdx,
          exhausted: false,
        });
      } else {
        cacheTailLogoUrl(keyAtCall, null);
        setState(INITIAL_EXHAUSTED);
      }
    }, [info, state.currentUrl, state.fallbacks, state.fallbackIdx]);

    const handleLoad = useCallback(
      (e: React.SyntheticEvent<HTMLImageElement>) => {
        if (e.currentTarget.naturalWidth === 0) {
          handleError();
          return;
        }
        if (state.currentUrl) {
          cacheTailLogoUrl(info.cacheKey, state.currentUrl);
        }
      },
      [handleError, info.cacheKey, state.currentUrl]
    );

    if (!info.cacheKey || state.exhausted || !state.currentUrl) {
      return <>{fallback}</>;
    }

    const isWingsuitTail = state.currentUrl.startsWith(WINGSUIT_TAIL_BASE);

    const imgEl = (
      <img
        src={state.currentUrl}
        alt={ariaHidden ? '' : alt ?? info.iata ?? info.icao ?? ''}
        aria-hidden={ariaHidden || undefined}
        loading={loading}
        onLoad={handleLoad}
        onError={handleError}
        className={className}
        style={isWingsuitTail ? { transform: 'scale(1.085)' } : undefined}
      />
    );

    if (wrapperClassName) {
      return <div className={wrapperClassName}>{imgEl}</div>;
    }

    return imgEl;
  }
);

AirlineTailLogo.displayName = 'AirlineTailLogo';
