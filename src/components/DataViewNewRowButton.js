import {
	Button,
	Dropdown,
	MenuGroup,
	MenuItem,
	Notice,
} from '@wordpress/components';
import { useCallback, useMemo, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { chevronDown, cog, layout, page, plus } from '@wordpress/icons';

import {
	instantiateTemplate,
	refreshTemplateLists,
	TEMPLATE_KIND_ROW,
	useCreateTemplate,
	useTemplates,
} from '../templates';
import { useCreateRowDocument } from './rowDocumentCreation';

import TemplatesManagerModal from './TemplatesManagerModal';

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

// Creates rows in a collection view: blank or from a template, with the
// values the view's `is` filters ask for, and `presetMeta` ahead of them.
// Starts from the collection's default template when asked to and it has
// one.
export function useCreateDataViewRow( {
	collectionId,
	view,
	fields,
	onCreated,
} ) {
	const [ isCreating, setIsCreating ] = useState( false );
	const [ error, setError ] = useState( null );
	const { templates, isResolving: areTemplatesResolving } = useTemplates( {
		kind: TEMPLATE_KIND_ROW,
		collectionId,
	} );
	const createRowDocument = useCreateRowDocument();
	// New starts from the collection's default template, if it has one. The
	// menu keeps a blank option next to the templates.
	const defaultTemplate = useMemo(
		() => templates.find( ( template ) => template.is_default ) ?? null,
		[ templates ]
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
		async (
			template = null,
			{ fallbackToBlank = false, presetMeta } = {}
		) => {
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
					refreshTemplateLists();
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
			onCreated,
			createRowDocument,
		]
	);

	return {
		createRow,
		createDefaultRow: ( presetMeta ) =>
			createRow( defaultTemplate, { fallbackToBlank: true, presetMeta } ),
		isCreating,
		error,
		setError,
		templates,
		areTemplatesResolving,
	};
}

// `presetMeta` sets values on the new row ahead of the filter prefill, like
// the value of the board column the row is created in. On a calendar day the
// button is a small "+" named by `label`, without the templates menu.
export default function DataViewNewRowButton( {
	collectionId,
	view,
	fields,
	onCreated,
	disabled,
	presetMeta,
	presentation = 'footer',
	label,
} ) {
	const [ isCreatingTemplate, setIsCreatingTemplate ] = useState( false );
	const [ isManagingTemplates, setIsManagingTemplates ] = useState( false );
	const {
		createRow,
		createDefaultRow,
		isCreating,
		error,
		setError,
		templates,
		areTemplatesResolving,
	} = useCreateDataViewRow( { collectionId, view, fields, onCreated } );
	const createTemplate = useCreateTemplate();

	const createRowTemplate = useCallback( async () => {
		if ( ! collectionId ) {
			return;
		}
		setIsCreatingTemplate( true );
		setError( null );
		try {
			await createTemplate( { kind: TEMPLATE_KIND_ROW, collectionId } );
		} catch ( err ) {
			setError(
				err?.message ?? __( "Couldn't create the template.", 'cortext' )
			);
		} finally {
			setIsCreatingTemplate( false );
		}
	}, [ collectionId, createTemplate, setError ] );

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
			onClick={ () => createDefaultRow( presetMeta ) }
			isBusy={ isCreating }
			disabled={ disabled || isCreating || ! collectionId }
		>
			{ __( 'New', 'cortext' ) }
		</Button>
	);
	const optionsMenu = (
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
								createRow( null, { presetMeta } );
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
									createRow( template, { presetMeta } );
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
	);
	const controlsClassName =
		'cortext-data-view__new-row-controls' +
		( presentation === 'footer'
			? ' cortext-data-view__new-row-controls--footer'
			: '' );
	const controls = (
		<div className={ controlsClassName }>
			{ primaryButton }
			{ optionsMenu }
		</div>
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
	const templatesManager = isManagingTemplates ? (
		<TemplatesManagerModal
			kind={ TEMPLATE_KIND_ROW }
			collectionId={ collectionId }
			onClose={ () => setIsManagingTemplates( false ) }
		/>
	) : null;

	if ( presentation === 'calendar-day' ) {
		return (
			<>
				<Button
					className="cortext-calendar__new-row"
					size="small"
					icon={ plus }
					label={ label }
					onClick={ () => createDefaultRow( presetMeta ) }
					isBusy={ isCreating }
					disabled={ disabled || isCreating || ! collectionId }
				/>
				{ notice }
			</>
		);
	}

	if ( presentation === 'grid-card' ) {
		return (
			<div className="cortext-data-view__new-row-card-wrapper">
				{ controls }
				{ notice }
				{ templatesManager }
			</div>
		);
	}

	return (
		<>
			{ controls }
			{ notice }
			{ templatesManager }
		</>
	);
}
