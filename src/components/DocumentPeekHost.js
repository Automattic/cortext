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
import { useSurfaceFocusIntent } from './SurfaceFocusContext';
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
		dismissDocument,
		goBack,
	} = useDocumentPeekSurface();

	const params = useParams( { strict: false } );
	const routeDocId = parseIdFromUri( params?._splat ?? '' );
	const peekRef = useRef( peek );
	peekRef.current = peek;
	const { leave: leaveSurfaceFocus } = useSurfaceFocusIntent();
	useEffect(
		() => () => leaveSurfaceFocus( peek?.id ),
		[ leaveSurfaceFocus, peek?.id ]
	);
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
		peekRef.current?.source?.updateFieldOptions?.( recordId, nextOptions );
	}, [] );
	const updateFieldFormat = useCallback( ( recordId, nextFormat ) => {
		const fieldId = `field-${ recordId }`;
		setFormatOverrides( ( current ) => ( {
			...current,
			[ fieldId ]: nextFormat ?? null,
		} ) );
		peekRef.current?.source?.updateFieldFormat?.( recordId, nextFormat );
	}, [] );
	const refreshRows = useCallback( () => {
		peekRef.current?.source?.refresh?.();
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
		return peek?.source?.subscribeToRowList?.( () => {
			setRowListRevision( ( current ) => current + 1 );
		} );
	}, [ peek?.source ] );

	// Opening the doc that is already the background route would mount a second
	// editor for the same post and loop. Treat it as "go back": close the
	// redundant peek instead of rendering it, without adding a step. A peek leaving for full screen
	// points the route at itself on purpose and closes in the route's swap.
	const isCircular =
		!! peek &&
		! peek.isExiting &&
		routeDocId !== null &&
		String( peek.docId ) === String( routeDocId );
	useEffect( () => {
		if ( isCircular ) {
			dismissDocument();
		}
	}, [ isCircular, dismissDocument ] );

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
			{ ( {
				fields,
				allFields,
				detailLayoutEntries,
				traits,
				propertiesRecord,
				mutationContext: kindMutationContext,
				banner,
				actions,
			} ) => (
				<DocumentPeekSlot.Fill>
					<CurrentViewModeProvider value={ peek.mode }>
						<RowDetailView
							actions={ actions }
							allFields={ allFields }
							back={ peek.back }
							banner={ banner }
							canGoNext={ canGoNext }
							canGoPrevious={ canGoPrevious }
							collectionId={ peek.collectionId }
							detailLayoutEntries={ detailLayoutEntries }
							fields={ fields }
							isPinned={ isPinned }
							mode={ peek.mode }
							mutationContext={
								kindMutationContext ?? mutationContext
							}
							onApi={ setDetailApi }
							onBack={ goBack }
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
							propertiesRecord={ propertiesRecord }
							row={ tentativeRow }
							rowId={ peek.docId }
							saveError={ saveError }
							traits={ traits }
						/>
					</CurrentViewModeProvider>
				</DocumentPeekSlot.Fill>
			) }
		</DetailData>
	);
}
