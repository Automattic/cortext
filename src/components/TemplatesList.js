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
import { useMemo, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { copy, pencil, trash } from '@wordpress/icons';

import './TemplatesList.scss';

import useCollectionFields from '../hooks/useCollectionFields';
import {
	TEMPLATE_KIND_ROW,
	deleteTemplate,
	duplicateTemplate,
	setTemplateDefault,
	useTemplates,
} from '../templates';

const TABLE_LAYOUT = { density: 'compact' };
const DEFAULT_LAYOUTS = { table: { layout: TABLE_LAYOUT } };

function templateTitle( template ) {
	return template.title || __( 'Untitled template', 'cortext' );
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
 * @param {Object}   props
 * @param {string}   props.kind           Template kind, page or row.
 * @param {?number}  props.collectionId   Collection, for row templates.
 * @param {Function} props.onEdit         Called with a template id to open it.
 * @param {?string}  props.error          A failed create, from the caller.
 * @param {Function} props.onDismissError Clears `error`.
 */
export default function TemplatesList( {
	kind,
	collectionId = null,
	onEdit,
	error: createError = null,
	onDismissError,
} ) {
	const isRow = kind === TEMPLATE_KIND_ROW;
	const { templates, isResolving } = useTemplates( { kind, collectionId } );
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
		sort: { field: 'title', direction: 'asc' },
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
						<Button
							className="cortext-templates-list__title"
							variant="link"
							onClick={ () => onEdit( item.id ) }
						>
							{ templateTitle( item ) }
						</Button>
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
		],
		[ fieldLabels, onEdit ]
	);

	const actions = useMemo( () => {
		return [
			{
				id: 'edit',
				label: __( 'Edit', 'cortext' ),
				icon: pencil,
				callback: ( [ item ] ) => onEdit( item.id ),
			},
			{
				id: 'set-default',
				label: __( 'Use as default', 'cortext' ),
				isEligible: ( item ) => ! item.is_default,
				callback: async ( [ item ] ) => {
					setError( null );
					try {
						await setTemplateDefault( item.id, true );
					} catch {
						setError(
							__(
								"Couldn't change the default template.",
								'cortext'
							)
						);
					}
				},
			},
			{
				id: 'unset-default',
				label: __( 'Stop using as default', 'cortext' ),
				isEligible: ( item ) => Boolean( item.is_default ),
				callback: async ( [ item ] ) => {
					setError( null );
					try {
						await setTemplateDefault( item.id, false );
					} catch {
						setError(
							__(
								"Couldn't change the default template.",
								'cortext'
							)
						);
					}
				},
			},
			{
				id: 'duplicate',
				label: __( 'Duplicate', 'cortext' ),
				icon: copy,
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
	}, [ onEdit ] );

	const { data, paginationInfo } = useMemo(
		() => filterSortAndPaginate( templates, view, viewFields ),
		[ templates, view, viewFields ]
	);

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
							{ templates.length
								? __( 'No templates match.', 'cortext' )
								: __(
										'No templates yet. Start one with New template.',
										'cortext'
								  ) }
						</Text>
					}
				/>
			) }
		</>
	);
}
