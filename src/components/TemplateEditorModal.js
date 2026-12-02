import {
	Button,
	Modal,
	Notice,
	SlotFillProvider,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalConfirmDialog as ConfirmDialog,
} from '@wordpress/components';
import { store as coreDataStore, useEntityRecord } from '@wordpress/core-data';
import { useReducedMotion } from '@wordpress/compose';
import { useDispatch } from '@wordpress/data';
import { EditorProvider } from '@wordpress/editor';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __, isRTL, sprintf } from '@wordpress/i18n';
import {
	chevronLeft,
	chevronRight,
	closeSmall,
	copy,
	trash,
} from '@wordpress/icons';

import './RowDetailView.scss';
import './TemplateEditorModal.scss';

import { getEditorSettings } from './initEditor';
import { ActiveEditorProvider, useActiveEditor } from './ActiveEditorContext';
import { DocumentPropertiesProvider } from './DocumentPropertiesContext';
import { EditorSurfaceProvider } from './EditorSurfaceContext';
import EditorBody from './EditorBody';
import CortextLinkSuggestions from './CortextLinkSuggestions';
import { RowMutationContext } from './EditableCell';
import useAutosave from '../hooks/useAutosave';
import {
	TEMPLATE_KIND_ROW,
	TEMPLATE_POST_TYPE,
	deleteTemplate,
	duplicateTemplate,
	fetchTemplate,
	notifyTemplatesChanged,
	updateTemplate,
} from '../templates';

const TEMPLATE_EDITOR_CSS = `
	body {
		background: #fff;
	}

	.editor-styles-wrapper {
		box-sizing: border-box;
		min-height: 100%;
		padding: 24px 32px 48px;
	}

	.editor-styles-wrapper .wp-block-post-content {
		margin-block-start: 0;
	}

	.editor-styles-wrapper > .block-editor-block-list__layout,
	.editor-styles-wrapper .block-editor-block-list__layout.is-root-container {
		min-height: 180px;
	}
`;

const TEMPLATE_EXTRA_STYLES = [ { css: TEMPLATE_EDITOR_CSS } ];

// Matches the slide-out in TemplateEditorModal.scss.
const BACK_ANIMATION_MS = 200;

function TemplateAutosaveBridge( { onApi, onSaved, templateId } ) {
	const { flushNow, status } = useAutosave();
	// Property saves register with the modal's own provider, so this waits
	// for the template's queued and in-flight property saves only.
	const { flushActiveEditor: flushPropertySaves } = useActiveEditor();
	// Dropping the edits leaves nothing dirty, so the save on unmount
	// doesn't write the discarded changes after all.
	const { clearEntityRecordEdits } = useDispatch( coreDataStore );
	const discard = useCallback(
		() =>
			clearEntityRecordEdits(
				'postType',
				TEMPLATE_POST_TYPE,
				templateId
			),
		[ clearEntityRecordEdits, templateId ]
	);

	useEffect( () => {
		onApi?.( { flushNow, flushPropertySaves, discard } );
		return () => onApi?.( null );
	}, [ discard, flushNow, flushPropertySaves, onApi ] );

	useEffect( () => {
		if ( status === 'saved' ) {
			onSaved?.();
		}
	}, [ onSaved, status ] );

	return null;
}

export default function TemplateEditorModal( {
	collectionId = null,
	fields = [],
	kind,
	onBack,
	onClose,
	onOpenTemplate,
	templateId,
} ) {
	const apiRef = useRef( null );
	// Opened from the templates list, the editor can go back to it.
	const canGoBack = typeof onBack === 'function';
	const isReducedMotion = useReducedMotion();
	const [ isLeaving, setIsLeaving ] = useState( false );
	// Where Retry and Discard go after a failed save: back or closed.
	const [ exitTarget, setExitTarget ] = useState( 'close' );
	const [ error, setError ] = useState( null );
	const [ actionError, setActionError ] = useState( null );
	const [ isConfirmingDelete, setIsConfirmingDelete ] = useState( false );
	const [ isBusy, setIsBusy ] = useState( false );
	// The defaults come from the templates endpoint, which is also where they
	// are saved. The editor's cached record doesn't see those saves.
	const [ fieldValues, setFieldValues ] = useState( null );
	const [ didDefaultsFail, setDidDefaultsFail ] = useState( false );
	// The API replaces the entire map, so overlapping saves must run in order
	// or a slower response can overwrite a newer field value.
	const fieldValuesRef = useRef( {} );
	const fieldSaveChainRef = useRef( Promise.resolve() );
	const { record, hasResolved } = useEntityRecord(
		'postType',
		TEMPLATE_POST_TYPE,
		templateId
	);
	const isRowTemplate = kind === TEMPLATE_KIND_ROW;
	// Only properties a template can fill in: system ones, rollups and
	// formulas are read-only and would only list empty rows.
	const templateFields = useMemo(
		() =>
			isRowTemplate
				? fields.filter( ( field ) => field.editable !== false )
				: [],
		[ fields, isRowTemplate ]
	);
	const { record: collection } = useEntityRecord(
		'postType',
		'crtxt_document',
		collectionId,
		{ enabled: isRowTemplate && Boolean( collectionId ) }
	);
	// A template isn't a stored document, so it has no traits to load. A row
	// template shows its collection's properties; a page template shows none.
	const traits = useMemo(
		() =>
			isRowTemplate && collection
				? [
						{
							id: Number( collectionId ),
							title: collection.title?.raw ?? '',
							singular_name:
								collection.meta?.cortext_singular_name ?? '',
						},
				  ]
				: [],
		[ collection, collectionId, isRowTemplate ]
	);

	useEffect( () => {
		if ( ! isRowTemplate ) {
			setFieldValues( {} );
			return undefined;
		}
		let isCurrent = true;
		fetchTemplate( templateId )
			.then( ( template ) => {
				if ( isCurrent ) {
					const next = template?.field_values ?? {};
					fieldValuesRef.current = next;
					setFieldValues( next );
				}
			} )
			.catch( () => {
				if ( isCurrent ) {
					setDidDefaultsFail( true );
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ isRowTemplate, templateId ] );
	const isReady = Boolean( record ) && fieldValues !== null;
	// The canvas stays hidden behind the spinner until it has painted, then
	// fades in the way a peek's document does.
	const [ paneState, setPaneState ] = useState( 'preparing' );
	const showCanvas = useCallback( () => setPaneState( 'entering' ), [] );
	const didLoadFail = ( ! record && hasResolved ) || didDefaultsFail;

	const saveEverything = useCallback( async () => {
		const api = apiRef.current;
		return (
			( await api?.flushNow?.() ) !== false &&
			( await api?.flushPropertySaves?.() ) !== false
		);
	}, [] );

	// The Modal already animates out on Escape or an outside click, so those
	// exits skip the slide.
	const exitTo = useCallback(
		( target, { animate = true } = {} ) => {
			if ( target !== 'back' ) {
				onClose?.();
				return;
			}
			if ( ! animate || isReducedMotion ) {
				onBack();
				return;
			}
			setIsLeaving( true );
			window.setTimeout( onBack, BACK_ANIMATION_MS );
		},
		[ isReducedMotion, onBack, onClose ]
	);

	const saveAndExit = useCallback(
		async ( target, options ) => {
			setExitTarget( target );
			setError( null );
			if ( ! ( await saveEverything() ) ) {
				setError( __( "Couldn't save the template.", 'cortext' ) );
				return;
			}
			exitTo( target, options );
		},
		[ exitTo, saveEverything ]
	);

	// Saves first, so the copy has what the user sees, then opens the copy.
	const duplicate = useCallback( async () => {
		setActionError( null );
		setIsBusy( true );
		try {
			if ( ! ( await saveEverything() ) ) {
				setError( __( "Couldn't save the template.", 'cortext' ) );
				return;
			}
			const copied = await duplicateTemplate( templateId );
			notifyTemplatesChanged( { kind, collectionId } );
			if ( copied?.id ) {
				onOpenTemplate?.( copied.id );
			}
		} catch {
			setActionError(
				__( "Couldn't duplicate the template.", 'cortext' )
			);
		} finally {
			setIsBusy( false );
		}
	}, [ collectionId, kind, onOpenTemplate, saveEverything, templateId ] );

	const deleteAndClose = useCallback( async () => {
		setIsConfirmingDelete( false );
		setActionError( null );
		setIsBusy( true );
		try {
			await deleteTemplate( templateId );
		} catch {
			setActionError( __( "Couldn't delete the template.", 'cortext' ) );
			setIsBusy( false );
			return;
		}
		// Nothing left to save once the template is gone.
		apiRef.current?.discard?.();
		notifyTemplatesChanged( { kind, collectionId } );
		exitTo( canGoBack ? 'back' : 'close' );
	}, [ canGoBack, collectionId, exitTo, kind, templateId ] );

	// The way out when the title or content keeps failing to save.
	const discardAndExit = useCallback( () => {
		apiRef.current?.discard?.();
		exitTo( exitTarget );
	}, [ exitTarget, exitTo ] );

	const saveTemplateField = useCallback(
		( rowId, fieldId, value ) => {
			const save = async () => {
				const nextValues = {
					...fieldValuesRef.current,
					[ fieldId ]: value,
				};
				fieldValuesRef.current = nextValues;
				setFieldValues( nextValues );
				const template = await updateTemplate( rowId, {
					field_values: nextValues,
				} );
				const savedValues = template?.field_values ?? nextValues;
				fieldValuesRef.current = savedValues;
				setFieldValues( savedValues );
				notifyTemplatesChanged( { kind, collectionId } );
				return {
					id: rowId,
					meta: savedValues,
					cortext_hydrated_meta: {},
				};
			};
			const request = fieldSaveChainRef.current.then( save, save );
			fieldSaveChainRef.current = request.catch( () => {} );
			return request;
		},
		[ collectionId, kind ]
	);

	const mutationContext = useMemo(
		() => ( {
			saveRowField: isRowTemplate ? saveTemplateField : null,
			canEditCells: true,
			layoutType: 'modal',
			optionOverrides: {},
			updateFieldOptions: () => {},
			formatOverrides: {},
			updateFieldFormat: () => {},
			refreshRows: () => {},
		} ),
		[ isRowTemplate, saveTemplateField ]
	);

	const templateRow = useMemo(
		() =>
			record
				? {
						...record,
						id: templateId,
						title: record.title,
						meta: fieldValues ?? {},
						cortext_hydrated_meta: {},
				  }
				: null,
		[ fieldValues, record, templateId ]
	);

	const handleSaved = useCallback( () => {
		// A later save went through, so the earlier failure no longer applies.
		setError( null );
		notifyTemplatesChanged( { kind, collectionId } );
	}, [ collectionId, kind ] );

	return (
		<Modal
			className={ [
				'cortext-template-editor-modal',
				canGoBack && 'is-stacked',
				isLeaving && 'is-leaving',
			]
				.filter( Boolean )
				.join( ' ' ) }
			overlayClassName={
				isLeaving
					? 'cortext-template-editor-overlay is-leaving'
					: 'cortext-template-editor-overlay'
			}
			title={ __( 'Document template', 'cortext' ) }
			onRequestClose={ () =>
				saveAndExit( canGoBack ? 'back' : 'close', {
					animate: false,
				} )
			}
			__experimentalHideHeader
		>
			<div className="cortext-row-detail cortext-row-detail--modal">
				<div
					className="cortext-row-detail__frame"
					data-properties-visible="true"
				>
					<div className="cortext-row-detail__header">
						<div
							className="cortext-row-detail__toolbar"
							role="toolbar"
							aria-label={ __(
								'Document template actions',
								'cortext'
							) }
						>
							{ canGoBack ? (
								<div className="cortext-row-detail__toolbar-group">
									<Button
										className="cortext-row-detail__toolbar-button"
										icon={
											isRTL() ? chevronRight : chevronLeft
										}
										onClick={ () => saveAndExit( 'back' ) }
										disabled={ isLeaving }
									>
										{ __( 'Templates', 'cortext' ) }
									</Button>
								</div>
							) : null }
							<div className="cortext-row-detail__toolbar-group cortext-row-detail__toolbar-group--end">
								{ isReady ? (
									<>
										<Button
											className="cortext-row-detail__toolbar-button cortext-row-detail__toolbar-button--icon"
											icon={ copy }
											label={ __(
												'Duplicate template',
												'cortext'
											) }
											onClick={ duplicate }
											disabled={ isBusy }
										/>
										<Button
											className="cortext-row-detail__toolbar-button cortext-row-detail__toolbar-button--icon"
											icon={ trash }
											label={ __(
												'Delete template',
												'cortext'
											) }
											onClick={ () =>
												setIsConfirmingDelete( true )
											}
											disabled={ isBusy }
											isDestructive
										/>
									</>
								) : null }
								<Button
									className="cortext-row-detail__toolbar-button cortext-row-detail__toolbar-button--close"
									icon={ closeSmall }
									label={ __( 'Close', 'cortext' ) }
									onClick={ () => saveAndExit( 'close' ) }
								/>
							</div>
						</div>
					</div>
					{ error ? (
						<Notice
							className="cortext-row-detail__notice"
							status="error"
							isDismissible={ false }
							actions={ [
								{
									label: __( 'Retry', 'cortext' ),
									onClick: () => saveAndExit( exitTarget ),
									variant: 'primary',
								},
								{
									label: __( 'Discard', 'cortext' ),
									onClick: discardAndExit,
									variant: 'tertiary',
								},
							] }
						>
							{ error }
						</Notice>
					) : null }
					{ actionError ? (
						<Notice
							className="cortext-row-detail__notice"
							status="error"
							onRemove={ () => setActionError( null ) }
						>
							{ actionError }
						</Notice>
					) : null }
					{ didLoadFail ? (
						<Notice
							className="cortext-row-detail__notice"
							status="error"
							isDismissible={ false }
						>
							{ __( "Couldn't open the template.", 'cortext' ) }
						</Notice>
					) : null }
					{ ! didLoadFail ? (
						<div className="cortext-row-detail__pane-stack">
							{ paneState === 'preparing' ? (
								<div className="cortext-row-detail__pane cortext-row-detail__pane--loading">
									<Spinner />
								</div>
							) : null }
							{ isReady ? (
								<div
									className="cortext-row-detail__pane"
									data-state={ paneState }
								>
									<ActiveEditorProvider>
										<EditorProvider
											post={ record }
											settings={ getEditorSettings() }
											useSubRegistry
										>
											<CortextLinkSuggestions />
											<SlotFillProvider>
												<EditorSurfaceProvider
													hasBlockInspector={ false }
												>
													<RowMutationContext.Provider
														value={
															mutationContext
														}
													>
														<DocumentPropertiesProvider
															collectionId={
																collectionId
															}
															rowId={ templateId }
															traits={ traits }
															fields={
																templateFields
															}
															allFields={
																templateFields
															}
															detailLayoutEntries={ [] }
															fallbackRecord={
																templateRow
															}
															isVisible
														>
															<TemplateAutosaveBridge
																templateId={
																	templateId
																}
																onApi={ (
																	api
																) => {
																	apiRef.current =
																		api;
																} }
																onSaved={
																	handleSaved
																}
															/>
															<EditorBody
																isActive
																onReady={
																	showCanvas
																}
																showIdentityActions={
																	false
																}
																postId={
																	templateId
																}
																postType={
																	TEMPLATE_POST_TYPE
																}
																extraStyles={
																	TEMPLATE_EXTRA_STYLES
																}
															/>
														</DocumentPropertiesProvider>
													</RowMutationContext.Provider>
												</EditorSurfaceProvider>
											</SlotFillProvider>
										</EditorProvider>
									</ActiveEditorProvider>
								</div>
							) : null }
						</div>
					) : null }
				</div>
			</div>
			{ isConfirmingDelete ? (
				<ConfirmDialog
					size="small"
					onConfirm={ deleteAndClose }
					onCancel={ () => setIsConfirmingDelete( false ) }
					confirmButtonText={ __( 'Delete', 'cortext' ) }
				>
					{ sprintf(
						/* translators: %s: template title */
						__(
							'Delete “%s”? It disappears from every New menu, and documents created from it keep their content. This can’t be undone.',
							'cortext'
						),
						record?.title?.raw ||
							__( 'Untitled template', 'cortext' )
					) }
				</ConfirmDialog>
			) : null }
		</Modal>
	);
}
