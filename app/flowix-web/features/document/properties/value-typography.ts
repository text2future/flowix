import { createContext, useContext, type CSSProperties } from 'react';

/** Carries cell typography through portaled property editors. */
export const PropertyValueTypographyContext = createContext<CSSProperties | undefined>(undefined);

export function propertyValueTypography(baseFontSize: string, scaleByDocumentTag = true): CSSProperties {
  return {
    '--property-value-base-font-size': baseFontSize,
    '--property-value-font-size': scaleByDocumentTag
      ? `calc(${baseFontSize} * var(--document-tag-font-scale, 0.95))`
      : baseFontSize,
  } as CSSProperties;
}

export function usePropertyValueTypography() {
  return useContext(PropertyValueTypographyContext);
}
