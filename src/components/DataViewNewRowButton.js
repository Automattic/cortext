import {
	Button,
	Dropdown,
	MenuGroup,
	MenuItem,
	Notice,
} from '@wordpress/components';
import {
	lazy,
	Suspense,
	useCallback,
	useMemo,
	useState,
} from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { chevronDown, cog, layout, page, plus } from '@wordpress/icons';

import {
	createTemplate,
	instantiateTemplate,
	notifyTemplatesChanged,
	TEMPLATE_KIND_ROW,
	TEMPLATES_EXPERIMENT_ID,
	useTemplates,
} from '../templates';
import { isExperimentEnabled } from '../settings';
import { useCreateRowDocument } from './rowDocumentCreation';

import TemplatesManagerModal from './TemplatesManagerModal';

const TemplateEditorModal = lazy( () =>
	import( /* webpackChunkName: "editor" */ './TemplateEditorModal' )
);

// Only scalar `is` filters can be copied without changing their meaning.
// Filtering itself remains server-side.
function prefillFromFilters( filters, fieldIds ) {
	const prefill = {};
	if ( ! Array.isArray( filters ) ) {
		return prefill;
	}
	for ( const filter of filters ) {
		if ( ! filter || typeof filter !== 'object' ) {
			continue;
		}
		const op = filter.operator;
		if ( op !== 'is' ) {
			continue;
		}
		const { field, value } = filter;
		if ( ! field || field === 'title' ) {
			continue;
		}
		if ( Array.isArray( value ) || value === null || value === undefined ) {
			continue;
		}
		if ( ! fieldIds.has( field ) ) {
			continue;
		}
		prefill[ field ] = value;
	}
	return prefill;
}

// `presetMeta` sets values on the new row ahead of the filter prefill, like
// the value of the board column the row is created in.
export default function DataViewNewRowButton( {
	collectionId,
	view,
	fields,
	onCreated,
	disabled,
	presetMeta,
	presentation = 'footer',
} ) {
	const templatesEnabled = isExperimentEnabled( TEMPLATES_EXPERIMENT_ID );
	const [ isCreating, setIsCreating ] = useState( false );
	const [ isCreatingTemplate, setIsCreatingTemplate ] = useState( false );
	const [ editingTemplateId, setEditingTemplateId ] = useState( null );
	const [ isManagingTemplates, setIsManagingTemplates ] = useState( false );
	const [ error, setError ] = useState( null );
	const { templates, isResolving: areTemplatesResolving } = useTemplates( {
		kind: TEMPLATE_KIND_ROW,
		collectionId,
		enabled: templatesEnabled,
	} );
	const createRowDocument = useCreateRowDocument();
	// New starts from the collection's default template, if it has one. The
	// menu keeps a blank option next to the templates.
	const defaultTemplate = useMemo(
		() =>
			templatesEnabled
				? templates.find( ( template ) => template.is_default ) ?? null
				: null,
		[ templates, templatesEnabled ]
	);

	const prefillableFieldIds = useMemo(
		() =>
			new Set(
				( fields ?? [] )
					.filter(
						( f ) =>
							f.editable !== false && f.cortextType !== 'rollup'
					)
					.map( ( f ) => f.id )
			),
		[ fields ]
	);

	const createRow = useCallback(
		async ( template = null, { fallbackToBlank = false } = {} ) => {
			setIsCreating( true );
			setError( null );
			const meta = {
				...prefillFromFilters( view?.filters, prefillableFieldIds ),
				...presetMeta,
			};
			try {
				let created;
				try {
					created = template?.id
						? await instantiateTemplate( template.id, {
								field_values: meta,
						  } )
						: await createRowDocument( { collectionId, meta } );
				} catch ( err ) {
					if (
						! fallbackToBlank ||
						err?.code !== 'cortext_template_not_found'
					) {
						throw err;
					}
					// The default was deleted elsewhere. Refresh the menus and
					// start this one blank, as New does without a default.
					notifyTemplatesChanged( {
						kind: TEMPLATE_KIND_ROW,
						collectionId,
					} );
					created = await createRowDocument( { collectionId, meta } );
				}
				onCreated( created );
			} catch ( err ) {
				setError(
					err?.message ??
						__( "Couldn't create a document.", 'cortext' )
				);
			} finally {
				setIsCreating( false );
			}
		},
		[
			collectionId,
			view,
			prefillableFieldIds,
			presetMeta,
			onCreated,
			createRowDocument,
		]
	);

	const createRowTemplate = useCallback( async () => {
		if ( ! collectionId ) {
			return;
		}
		setIsCreatingTemplate( true );
		setError( null );
		try {
			const template = await createTemplate( {
				kind: TEMPLATE_KIND_ROW,
				collection_id: collectionId,
				title: __( 'Untitled template', 'cortext' ),
			} );
			notifyTemplatesChanged( {
				kind: TEMPLATE_KIND_ROW,
				collectionId,
			} );
			if ( template?.id ) {
				setEditingTemplateId( template.id );
			}
		} catch ( err ) {
			setError(
				err?.message ?? __( "Couldn't create the template.", 'cortext' )
			);
		} finally {
			setIsCreatingTemplate( false );
		}
	}, [ collectionId ] );

	const primaryClassName =
		'cortext-data-view__new-row' +
		( presentation === 'grid-card'
			? ' cortext-data-view__new-row-card'
			: '' ) +
		( presentation === 'list-row'
			? ' cortext-data-view__new-row-list'
			: '' ) +
		( presentation === 'board-column' ? ' cortext-board__new-row' : '' );

	const primaryButton = (
		<Button
			className={ primaryClassName }
			variant="tertiary"
			icon={ plus }
			onClick={ () =>
				createRow( defaultTemplate, { fallbackToBlank: true } )
			}
			isBusy={ isCreating }
			disabled={ disabled || isCreating || ! collectionId }
		>
			{ __( 'New', 'cortext' ) }
		</Button>
	);
	const optionsMenu = templatesEnabled ? (
		<Dropdown
			popoverProps={ { placement: 'bottom-start' } }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					className="cortext-data-view__new-row-template-menu"
					variant="tertiary"
					icon={ chevronDown }
					onClick={ onToggle }
					label={ __( 'Choose how to create a document', 'cortext' ) }
					disabled={
						disabled ||
						isCreating ||
						isCreatingTemplate ||
						areTemplatesResolving ||
						! collectionId
					}
					isPressed={ isOpen }
					aria-expanded={ isOpen }
				/>
			) }
			renderContent={ ( { onClose } ) => (
				<>
					<MenuGroup>
						<MenuItem
							icon={ plus }
							onClick={ () => {
								createRow();
								onClose();
							} }
						>
							{ __( 'Blank document', 'cortext' ) }
						</MenuItem>
						{ templates.map( ( template ) => (
							<MenuItem
								key={ template.id }
								icon={ page }
								onClick={ () => {
									createRow( template );
									onClose();
								} }
							>
								{ sprintf(
									/* translators: %s: template title. */
									__( 'Create from “%s”', 'cortext' ),
									template.title ||
										__( 'Untitled template', 'cortext' )
								) }
							</MenuItem>
						) ) }
					</MenuGroup>
					<MenuGroup>
						<MenuItem
							icon={ layout }
							onClick={ () => {
								createRowTemplate();
								onClose();
							} }
						>
							{ __( 'New template', 'cortext' ) }
						</MenuItem>
						<MenuItem
							icon={ cog }
							onClick={ () => {
								setIsManagingTemplates( true );
								onClose();
							} }
						>
							{ __( 'Manage templates…', 'cortext' ) }
						</MenuItem>
					</MenuGroup>
				</>
			) }
		/>
	) : null;
	const controlsClassName =
		'cortext-data-view__new-row-controls' +
		( presentation === 'footer'
			? ' cortext-data-view__new-row-controls--footer'
			: '' );
	const controls = templatesEnabled ? (
		<div className={ controlsClassName }>
			{ primaryButton }
			{ optionsMenu }
		</div>
	) : (
		primaryButton
	);
	const notice = error ? (
		<Notice
			status="error"
			isDismissible
			onRemove={ () => setError( null ) }
		>
			{ error }
		</Notice>
	) : null;
	const templateEditor =
		templatesEnabled && editingTemplateId ? (
			<Suspense fallback={ null }>
				<TemplateEditorModal
					key={ editingTemplateId }
					collectionId={ collectionId }
					fields={ fields ?? [] }
					kind={ TEMPLATE_KIND_ROW }
					templateId={ editingTemplateId }
					onBack={
						isManagingTemplates
							? () => setEditingTemplateId( null )
							: undefined
					}
					onClose={ () => {
						setEditingTemplateId( null );
						setIsManagingTemplates( false );
					} }
					onOpenTemplate={ setEditingTemplateId }
				/>
			</Suspense>
		) : null;
	const templatesManager =
		templatesEnabled && isManagingTemplates ? (
			<TemplatesManagerModal
				kind={ TEMPLATE_KIND_ROW }
				collectionId={ collectionId }
				fields={ fields ?? [] }
				onEdit={ setEditingTemplateId }
				onCreate={ createRowTemplate }
				onClose={ () => setIsManagingTemplates( false ) }
			>
				{ templateEditor }
			</TemplatesManagerModal>
		) : null;

	if ( presentation === 'grid-card' ) {
		return (
			<div className="cortext-data-view__new-row-card-wrapper">
				{ controls }
				{ notice }
				{ templatesManager ?? templateEditor }
			</div>
		);
	}

	return (
		<>
			{ controls }
			{ notice }
			{ templatesManager ?? templateEditor }
		</>
	);
}
