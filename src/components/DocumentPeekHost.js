import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { useParams } from '@tanstack/react-router';

import RowDetailView from './RowDetailView';
import { DocumentPeekSlot } from './DocumentPeekLayer';
import { CurrentViewModeProvider } from './CurrentViewModeContext';
import {
	useDocumentPeekActions,
	useDocumentPeekState,
	useDocumentPeekSurface,
} from './DocumentPeekProvider';
import { elementsFromOptions } from '../hooks/optionElements';
import { adjacentRowId } from './rowDetailUtils';
import { parseIdFromUri } from '../router/useResolveEntity';
import { getPeekDetailData } from './peek/detailData';

// Render the active peek into the peek layer's slot, in either mode. Keeping
// this separate stops relation chips and collection cells from importing
// RowDetailView and the editor stack.
export default function DocumentPeekHost() {
	const { peek, isPinned } = useDocumentPeekState();
	const { closeDocument, requestMode } = useDocumentPeekActions();
	const {
		saveError,
		setDetailApi,
		goToAdjacentDocument,
		retryPendingTransition,
		discardPendingTransition,
		togglePin,
	} = useDocumentPeekSurface();

	// Side peeks close on route change unless pinned. Modal mode floats over
	// the route, so it doesn't need the same gate.
	const params = useParams( { strict: false } );
	const splat = params?._splat ?? '';
	const routeDocId = parseIdFromUri( splat );
	const prevSplatRef = useRef( splat );
	const peekStateRef = useRef( { peek, isPinned } );
	peekStateRef.current = { peek, isPinned };
	const [ optionOverrides, setOptionOverrides ] = useState( {} );
	const [ formatOverrides, setFormatOverrides ] = useState( {} );
	const [ , setRowListRevision ] = useState( 0 );

	useEffect( () => {
		setOptionOverrides( {} );
		setFormatOverrides( {} );
	}, [ peek?.collectionId ] );

	const updateFieldOptions = useCallback( ( recordId, nextOptions ) => {
		const fieldId = `field-${ recordId }`;
		const elements = elementsFromOptions( nextOptions ) || [];
		setOptionOverrides( ( current ) => ( {
			...current,
			[ fieldId ]: elements,
		} ) );
		peekStateRef.current.peek?.source?.updateFieldOptions?.(
			recordId,
			nextOptions
		);
	}, [] );
	const updateFieldFormat = useCallback( ( recordId, nextFormat ) => {
		const fieldId = `field-${ recordId }`;
		setFormatOverrides( ( current ) => ( {
			...current,
			[ fieldId ]: nextFormat ?? null,
		} ) );
		peekStateRef.current.peek?.source?.updateFieldFormat?.(
			recordId,
			nextFormat
		);
	}, [] );
	const refreshRows = useCallback( () => {
		peekStateRef.current.peek?.source?.refresh?.();
	}, [] );
	const mutationContext = useMemo(
		() => ( {
			optionOverrides,
			updateFieldOptions,
			formatOverrides,
			updateFieldFormat,
			refreshRows,
		} ),
		[
			optionOverrides,
			updateFieldOptions,
			formatOverrides,
			updateFieldFormat,
			refreshRows,
		]
	);
	useEffect( () => {
		const prev = prevSplatRef.current;
		prevSplatRef.current = splat;
		if ( prev === splat ) {
			return;
		}
		const current = peekStateRef.current;
		if ( ! current.peek || current.peek.mode !== 'side' ) {
			return;
		}
		// Opening full screen closes the peek itself once the page swaps in.
		if ( current.isPinned || current.peek.isExiting ) {
			return;
		}
		closeDocument();
	}, [ splat, closeDocument ] );

	useEffect( () => {
		return peek?.source?.subscribeToRowList?.( () => {
			setRowListRevision( ( current ) => current + 1 );
		} );
	}, [ peek?.source ] );

	// Opening the doc that is already the background route would mount a second
	// editor for the same post and loop. Treat it as "go back": close the
	// redundant peek instead of rendering it. A peek leaving for full screen
	// points the route at itself on purpose and closes in the route's swap.
	const isCircular =
		!! peek &&
		! peek.isExiting &&
		routeDocId !== null &&
		String( peek.docId ) === String( routeDocId );
	useEffect( () => {
		if ( isCircular ) {
			closeDocument();
		}
	}, [ isCircular, closeDocument ] );

	if ( ! peek || isCircular ) {
		return null;
	}

	const rowList = peek.source?.getRowList?.() ?? [];
	const canGoNext = Boolean(
		peek.source && adjacentRowId( rowList, peek.docId, 1 )
	);
	const canGoPrevious = Boolean(
		peek.source && adjacentRowId( rowList, peek.docId, -1 )
	);
	// Use the current table row as a stopgap while useEntityRecord catches up.
	// The loading pane can show a title and icon instead of opening blank.
	const tentativeRow = rowList.find(
		( candidate ) => String( candidate?.id ) === String( peek.docId )
	);
	const DetailData = getPeekDetailData( peek.postType );

	// Side and center peeks share one surface, so switching modes keeps the
	// editor mounted and the shell resizes around it.
	return (
		<DetailData peek={ peek }>
			{ ( { fields, allFields, detailLayoutEntries } ) => (
				<DocumentPeekSlot.Fill>
					<CurrentViewModeProvider value={ peek.mode }>
						<RowDetailView
							allFields={ allFields }
							canGoNext={ canGoNext }
							canGoPrevious={ canGoPrevious }
							collectionId={ peek.collectionId }
							detailLayoutEntries={ detailLayoutEntries }
							fields={ fields }
							isPinned={ isPinned }
							mode={ peek.mode }
							mutationContext={ mutationContext }
							onApi={ setDetailApi }
							onClose={ closeDocument }
							onDiscardPending={ discardPendingTransition }
							onModeChange={ requestMode }
							onNext={ () => goToAdjacentDocument( 1 ) }
							onPrevious={ () => goToAdjacentDocument( -1 ) }
							onRestored={ refreshRows }
							onRetryPending={ retryPendingTransition }
							onSaved={ refreshRows }
							onTogglePin={ togglePin }
							postType={ peek.postType }
							row={ tentativeRow }
							rowId={ peek.docId }
							saveError={ saveError }
						/>
					</CurrentViewModeProvider>
				</DocumentPeekSlot.Fill>
			) }
		</DetailData>
	);
}
