import {
	Button,
	Modal,
	Notice,
	SlotFillProvider,
	Spinner,
} from '@wordpress/components';
import { store as coreDataStore, useEntityRecord } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { EditorProvider } from '@wordpress/editor';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { closeSmall } from '@wordpress/icons';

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

function fieldValuesFromRecord( record ) {
	return record?.meta?.cortext_template_field_values ?? {};
}

export default function TemplateEditorModal( {
	collectionId = null,
	fields = [],
	kind,
	onClose,
	templateId,
} ) {
	const apiRef = useRef( null );
	const [ error, setError ] = useState( null );
	const [ fieldValues, setFieldValues ] = useState( {} );
	// The API replaces the entire map, so overlapping saves must run in order
	// or a slower response can overwrite a newer field value.
	const fieldValuesRef = useRef( fieldValues );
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
		if ( record ) {
			const next = fieldValuesFromRecord( record );
			fieldValuesRef.current = next;
			setFieldValues( next );
		}
	}, [ record ] );

	const closeAfterSave = useCallback( async () => {
		setError( null );
		const api = apiRef.current;
		const didSave =
			( await api?.flushNow?.() ) !== false &&
			( await api?.flushPropertySaves?.() ) !== false;
		if ( ! didSave ) {
			setError( __( "Couldn't save the template.", 'cortext' ) );
			return;
		}
		onClose?.();
	}, [ onClose ] );

	// The way out when the title or content keeps failing to save.
	const discardAndClose = useCallback( () => {
		apiRef.current?.discard?.();
		onClose?.();
	}, [ onClose ] );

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
						meta: fieldValues,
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
			className="cortext-template-editor-modal"
			title={ __( 'Document template', 'cortext' ) }
			onRequestClose={ closeAfterSave }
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
							<div className="cortext-row-detail__toolbar-group cortext-row-detail__toolbar-group--end">
								<Button
									className="cortext-row-detail__toolbar-button cortext-row-detail__toolbar-button--close"
									icon={ closeSmall }
									label={ __( 'Close', 'cortext' ) }
									onClick={ closeAfterSave }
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
									onClick: closeAfterSave,
									variant: 'primary',
								},
								{
									label: __( 'Discard', 'cortext' ),
									onClick: discardAndClose,
									variant: 'tertiary',
								},
							] }
						>
							{ error }
						</Notice>
					) : null }
					{ ! record && hasResolved ? (
						<Notice
							className="cortext-row-detail__notice"
							status="error"
							isDismissible={ false }
						>
							{ __( "Couldn't open the template.", 'cortext' ) }
						</Notice>
					) : null }
					{ ! record && ! hasResolved ? (
						<div className="cortext-row-detail__pane cortext-row-detail__pane--loading">
							<Spinner />
						</div>
					) : null }
					{ record ? (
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
											value={ mutationContext }
										>
											<DocumentPropertiesProvider
												collectionId={ collectionId }
												rowId={ templateId }
												traits={ traits }
												fields={ templateFields }
												allFields={ templateFields }
												detailLayoutEntries={ [] }
												fallbackRecord={ templateRow }
												isVisible
											>
												<TemplateAutosaveBridge
													templateId={ templateId }
													onApi={ ( api ) => {
														apiRef.current = api;
													} }
													onSaved={ handleSaved }
												/>
												<EditorBody
													isActive
													showIdentityActions={
														false
													}
													postId={ templateId }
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
					) : null }
				</div>
			</div>
		</Modal>
	);
}
