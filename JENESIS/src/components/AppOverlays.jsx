import React from 'react';
import CalculatorModal from './CalculatorModal';
import MessengerPanel from './MessengerPanel';
import ShortcutsReference from './ShortcutsReference';
import { useShortcuts } from '../context/ShortcutsContext';
import { useAppMode } from '../context/AppModeContext';
import { canUseCalculator, canUseMessenger } from '../appIdentity';

/**
 * The overlays that shortcuts (and the header buttons) open. They are mounted
 * once at the application root, so the keyboard and the toolbar always drive
 * the same state and only one instance of each exists.
 *
 * Calculator and Messenger are additionally gated here by application identity:
 * even if state were ever mutated directly, neither overlay can mount inside
 * JENESIS Settings & Access Point or JENESIS Network & Maintenance.
 */
export default function AppOverlays() {
  const { appId } = useAppMode();
  const {
    calculatorOpen, closeCalculator,
    messengerOpen,
    referenceOpen
  } = useShortcuts();

  const calculatorAllowed = canUseCalculator(appId);
  const messengerAllowed = canUseMessenger(appId);

  return (
    <>
      {calculatorAllowed && calculatorOpen && <CalculatorModal onClose={closeCalculator} />}
      {messengerAllowed && messengerOpen && <MessengerPanel />}
      {referenceOpen && <ShortcutsReference />}
    </>
  );
}
