import {
	Button,
	Notice,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { DataViews, filterSortAndPaginate } from '@wordpress/dataviews/wp';
import { humanTimeDiff } from '@wordpress/date';
import { useCallback, useMemo, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import {
	arrowDown,
	arrowUp,
	copy,
	pencil,
	plus,
	trash,
} from '@wordpress/icons';

import './TemplatesList.scss';

import useCollectionFields from '../hooks/useCollectionFields';
import {
	TEMPLATE_KIND_ROW,
	deleteTemplate,
	duplicateTemplate,
	setTemplateDefault,
	sortMenuTemplates,
	useReorderTemplates,
	useTemplates,
} from '../templates';

const TABLE_LAYOUT = { density: 'compact' };
const DEFAULT_LAYOUTS = { table: { layout: TABLE_LAYOUT } };

function templateTitle( template ) {
	return template.title || __( 'Untitled template', 'cortext' );
}

// The blank document leads the list. It can't be edited or removed, and it is
// the default while no template is.
const BLANK_ID = 'blank';

function blankDocument( templates ) {
	return {
		id: BLANK_ID,
		title: __( 'Blank document', 'cortext' ),
		is_default: ! templates.some( ( template ) => template.is_default ),
		isBlank: true,
	};
}

function matchesSearch( item, search ) {
	return (
		! search ||
		templateTitle( item ).toLowerCase().includes( search.toLowerCase() )
	);
}

function isEmptyValue( value ) {
	return (
		value === null ||
		value === undefined ||
		value === '' ||
		( Array.isArray( value ) && value.length === 0 )
	);
}

// `modified` is the post's GMT time without a zone.
function editedAgo( template ) {
	return template.modified ? humanTimeDiff( `${ template.modified }Z` ) : '';
}

function DeleteTemplateModal( { items, closeModal, onDelete } ) {
	const [ item ] = items;
	const [ isDeleting, setIsDeleting ] = useState( false );
	return (
		<VStack spacing={ 5 }>
			<Text>
				{ sprintf(
					/* translators: %s: template title */
					__(
						'Delete “%s”? It disappears from every New menu, and documents created from it keep their content. This can’t be undone.',
						'cortext'
					),
					templateTitle( item )
				) }
			</Text>
			<HStack justify="flex-end">
				<Button
					variant="tertiary"
					onClick={ closeModal }
					disabled={ isDeleting }
				>
					{ __( 'Cancel', 'cortext' ) }
				</Button>
				<Button
					variant="primary"
					isDestructive
					isBusy={ isDeleting }
					disabled={ isDeleting }
					onClick={ async () => {
						setIsDeleting( true );
						await onDelete( item );
						closeModal?.();
					} }
				>
					{ __( 'Delete', 'cortext' ) }
				</Button>
			</HStack>
		</VStack>
	);
}

/**
 * Lists the templates of one kind (and, for rows, one collection) with ways
 * to edit, duplicate and delete them. The modal and the templates page both
 * show it.
 *
 * @param {Object}    props
 * @param {string}    props.kind           Template kind, page or row.
 * @param {?number}   props.collectionId   Collection, for row templates.
 * @param {Function}  props.onEdit         Called with a template id to open it.
 * @param {?Function} props.onUse          Called with a template to create a
 *                                         document from it, or with null for a
 *                                         blank one. Clicking a title does
 *                                         this instead of opening it.
 * @param {?string}   props.error          A failed create, from the caller.
 * @param {Function}  props.onDismissError Clears `error`.
 */
export default function TemplatesList( {
	kind,
	collectionId = null,
	onEdit,
	onUse = null,
	error: createError = null,
	onDismissError,
} ) {
	const isRow = kind === TEMPLATE_KIND_ROW;
	const { templates, isResolving } = useTemplates( { kind, collectionId } );
	const defaultTemplate = templates.find(
		( template ) => template.is_default
	);
	// The templates under the default, in the order the New menus list them.
	const ordered = useMemo(
		() =>
			sortMenuTemplates( templates ).filter(
				( template ) => ! template.is_default
			),
		[ templates ]
	);
	// The default, and the blank document, are -1: they lead the menus.
	const placeOf = useCallback(
		( item ) =>
			ordered.findIndex( ( template ) => template.id === item.id ),
		[ ordered ]
	);
	const reorderTemplates = useReorderTemplates();
	const { fields } = useCollectionFields( isRow ? collectionId : null );
	const [ actionError, setError ] = useState( null );
	const error = actionError ?? createError;
	const dismissError = () => {
		setError( null );
		onDismissError?.();
	};
	const [ view, setView ] = useState( () => ( {
		type: 'table',
		perPage: 50,
		page: 1,
		search: '',
		fields: isRow ? [ 'defaults', 'modified' ] : [ 'modified' ],
		titleField: 'title',
		sort: { field: 'order', direction: 'asc' },
		filters: [],
		layout: TABLE_LAYOUT,
	} ) );

	const fieldLabels = useMemo(
		() =>
			new Map(
				( fields ?? [] ).map( ( field ) => [ field.id, field.label ] )
			),
		[ fields ]
	);

	const viewFields = useMemo(
		() => [
			{
				id: 'title',
				label: __( 'Template', 'cortext' ),
				enableHiding: false,
				enableGlobalSearch: true,
				getValue: ( { item } ) => templateTitle( item ),
				render: ( { item } ) => (
					<span className="cortext-templates-list__name">
						{ item.isBlank && ! onUse ? (
							<span className="cortext-templates-list__blank">
								{ templateTitle( item ) }
							</span>
						) : (
							<Button
								className="cortext-templates-list__title"
								variant="link"
								onClick={ () =>
									onUse
										? onUse( item.isBlank ? null : item )
										: onEdit( item.id )
								}
							>
								{ templateTitle( item ) }
							</Button>
						) }
						{ item.is_default ? (
							<span className="cortext-templates-list__default">
								{ __( 'Default', 'cortext' ) }
							</span>
						) : null }
					</span>
				),
			},
			{
				id: 'defaults',
				label: __( 'Properties set', 'cortext' ),
				enableSorting: false,
				// A cleared default keeps its key with an empty value.
				getValue: ( { item } ) =>
					Object.entries( item.field_values ?? {} )
						.filter( ( [ , value ] ) => ! isEmptyValue( value ) )
						.map( ( [ key ] ) => fieldLabels.get( key ) )
						.filter( Boolean )
						.join( ', ' ),
			},
			{
				id: 'modified',
				label: __( 'Last edited', 'cortext' ),
				getValue: ( { item } ) => item.modified ?? '',
				render: ( { item } ) => editedAgo( item ),
			},
			{
				id: 'order',
				label: __( 'Menu order', 'cortext' ),
				enableGlobalSearch: false,
				// The default leads every New menu.
				getValue: ( { item } ) => placeOf( item ),
			},
		],
		[ fieldLabels, onEdit, onUse, placeOf ]
	);

	const actions = useMemo( () => {
		const isTemplate = ( item ) => ! item.isBlank;
		const changeDefault = async ( id, isDefault ) => {
			setError( null );
			try {
				await setTemplateDefault( id, isDefault );
			} catch {
				setError(
					__( "Couldn't change the default template.", 'cortext' )
				);
			}
		};
		const move = async ( item, offset ) => {
			const from = placeOf( item );
			const next = [ ...ordered ];
			next.splice( from, 1 );
			next.splice( from + offset, 0, item );
			setError( null );
			try {
				await reorderTemplates( next );
			} catch {
				setError(
					__( "Couldn't save the templates' order.", 'cortext' )
				);
			}
		};
		const use = onUse
			? [
					{
						id: 'use',
						label: __( 'Use template', 'cortext' ),
						icon: plus,
						isPrimary: true,
						callback: ( [ item ] ) =>
							onUse( item.isBlank ? null : item ),
					},
			  ]
			: [];
		return [
			...use,
			{
				id: 'edit',
				label: __( 'Edit', 'cortext' ),
				icon: pencil,
				isEligible: isTemplate,
				callback: ( [ item ] ) => onEdit( item.id ),
			},
			{
				id: 'set-default',
				label: __( 'Use as default', 'cortext' ),
				isEligible: ( item ) => ! item.is_default,
				// The blank document becomes the default when the template
				// that was stops being it.
				callback: ( [ item ] ) =>
					item.isBlank
						? changeDefault( defaultTemplate?.id, false )
						: changeDefault( item.id, true ),
			},
			{
				id: 'unset-default',
				label: __( 'Stop using as default', 'cortext' ),
				isEligible: ( item ) => isTemplate( item ) && item.is_default,
				callback: ( [ item ] ) => changeDefault( item.id, false ),
			},
			{
				id: 'move-up',
				label: __( 'Move up', 'cortext' ),
				icon: arrowUp,
				isEligible: ( item ) => placeOf( item ) > 0,
				callback: ( [ item ] ) => move( item, -1 ),
			},
			{
				id: 'move-down',
				label: __( 'Move down', 'cortext' ),
				icon: arrowDown,
				isEligible: ( item ) => {
					const place = placeOf( item );
					return place >= 0 && place < ordered.length - 1;
				},
				callback: ( [ item ] ) => move( item, 1 ),
			},
			{
				id: 'duplicate',
				label: __( 'Duplicate', 'cortext' ),
				icon: copy,
				isEligible: isTemplate,
				callback: async ( [ item ] ) => {
					setError( null );
					try {
						await duplicateTemplate( item.id );
					} catch {
						setError(
							__( "Couldn't duplicate the template.", 'cortext' )
						);
					}
				},
			},
			{
				id: 'delete',
				label: __( 'Delete', 'cortext' ),
				icon: trash,
				modalHeader: __( 'Delete template', 'cortext' ),
				modalSize: 'small',
				isEligible: isTemplate,
				RenderModal: ( props ) => (
					<DeleteTemplateModal
						{ ...props }
						onDelete={ async ( item ) => {
							setError( null );
							try {
								await deleteTemplate( item.id );
							} catch {
								setError(
									__(
										"Couldn't delete the template.",
										'cortext'
									)
								);
							}
						} }
					/>
				),
			},
		];
	}, [ defaultTemplate, onEdit, onUse, ordered, placeOf, reorderTemplates ] );

	const { data, paginationInfo } = useMemo( () => {
		const filtered = filterSortAndPaginate( templates, view, viewFields );
		const blank = blankDocument( templates );
		return view.page === 1 && matchesSearch( blank, view.search )
			? { ...filtered, data: [ blank, ...filtered.data ] }
			: filtered;
	}, [ templates, view, viewFields ] );

	return (
		<>
			{ error ? (
				<Notice status="error" onRemove={ dismissError }>
					{ error }
				</Notice>
			) : null }
			{ isResolving && ! templates.length ? (
				<div className="cortext-templates-list__loading">
					<Spinner />
				</div>
			) : (
				<DataViews
					data={ data }
					fields={ viewFields }
					view={ view }
					onChangeView={ setView }
					actions={ actions }
					paginationInfo={ paginationInfo }
					defaultLayouts={ DEFAULT_LAYOUTS }
					getItemId={ ( item ) => `${ item.id }` }
					empty={
						<Text variant="muted">
							{ __( 'No templates match.', 'cortext' ) }
						</Text>
					}
				/>
			) }
		</>
	);
}
