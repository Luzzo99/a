import { AccessibilityInfo } from 'react-native';

/** Has the screen reader, if there is one, say something that appeared by itself. */
export const announce = (text: string): void => AccessibilityInfo.announceForAccessibility(text);
