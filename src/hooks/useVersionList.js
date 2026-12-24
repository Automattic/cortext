import { usePrevious, useReducedMotion } from '@wordpress/compose';
import { useDispatch, useSelect } from '@wordpress/data';
import { useCallback, useEffect, useState } from '@wordpress/element';
import { store as interfaceStore } from '@wordpress/interface';

import { REVISION_HISTORY_PANEL } from '../components/editorPanelConstants';
import { dropHistoryRequest, useIsHistoryRequested } from './historyRequest';
import useInspectorScope from './useInspectorScope';
import usePhoneScreen from './usePhoneScreen';

// How long the list takes to slide away, as in Canvas.scss.
const SLIDE_MS = 280;

/**
 * The list of versions in History. On a phone, folding it leaves the open
 * version on its own; the list stays mounted, so it comes back as it was.
 * Folded before a version opens, it waits for it that way.
 *
 * @param {number}  documentId      The document in the editor.
 * @param {boolean} isRevisionsMode Whether a version is open.
 * @param {boolean} isShown         Whether this editor is the one on screen.
 * @return {{ isOpen: boolean, isFolded: boolean, open: Function, fold: Function, leave: Function }}
 *         Whether the list is on screen, whether it's folded, how to change
 *         that, and how to close History once the list has slid away.
 */
export default function useVersionList( documentId, isRevisionsMode, isShown ) {
	const isPhone = usePhoneScreen();
	const isReducedMotion = useReducedMotion();
	const scope = useInspectorScope();
	const { enableComplementaryArea, disableComplementaryArea } =
		useDispatch( interfaceStore );
	const isActive = useSelect(
		( select ) =>
			select( interfaceStore ).getActiveComplementaryArea( scope ) ===
			REVISION_HISTORY_PANEL,
		[ scope ]
	);
	// 'open', 'folded', or 'leaving' while it slides away for good.
	const [ state, setState ] = useState( 'open' );
	const isFolded = isPhone && state !== 'open';

	// Leaving a version, or restoring it, leaves History too, once its list
	// has slid away.
	const wasRevisionsMode = usePrevious( isRevisionsMode );
	const hasLeft = isShown && isPhone && wasRevisionsMode && ! isRevisionsMode;
	useEffect( () => {
		if ( hasLeft ) {
			setState( 'leaving' );
		}
	}, [ hasLeft ] );
	useEffect( () => {
		if ( state !== 'leaving' || isRevisionsMode ) {
			return undefined;
		}
		const timer = setTimeout(
			() => {
				disableComplementaryArea( scope );
				setState( 'open' );
			},
			isReducedMotion ? 0 : SLIDE_MS
		);
		return () => clearTimeout( timer );
	}, [
		disableComplementaryArea,
		isReducedMotion,
		isRevisionsMode,
		scope,
		state,
	] );
	// Closed by its button or by Back while it waited for a version.
	const isClosed = ! isActive && ! isRevisionsMode;
	useEffect( () => {
		if ( isClosed ) {
			setState( 'open' );
		}
	}, [ isClosed ] );

	// Turning a phone upright closes the sidebar. With a version open, the list
	// is only out of the way when it's folded.
	const isLost =
		isShown && isPhone && isRevisionsMode && ! isActive && state === 'open';
	useEffect( () => {
		if ( isLost ) {
			enableComplementaryArea( scope, REVISION_HISTORY_PANEL );
		}
	}, [ enableComplementaryArea, isLost, scope ] );

	const open = useCallback( () => {
		setState( 'open' );
		enableComplementaryArea( scope, REVISION_HISTORY_PANEL );
	}, [ enableComplementaryArea, scope ] );
	const fold = useCallback( () => setState( 'folded' ), [] );
	const leave = useCallback( () => setState( 'leaving' ), [] );

	const isRequested = useIsHistoryRequested( documentId );
	useEffect( () => {
		if ( isRequested && isShown ) {
			dropHistoryRequest();
			open();
		}
	}, [ isRequested, isShown, open ] );

	return { isOpen: isActive && ! isFolded, isFolded, open, fold, leave };
}
