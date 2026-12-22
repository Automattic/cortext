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
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { addCard, copy, pencil, trash } from '@wordpress/icons';

import './TemplatesList.scss';
// The start's inline tokens are drawn as the editor draws them.
import './mention/mention.scss';

import Badge from './Badge';
import DataViewRowReorder from './DataViewRowReorder';
import { hydrateMentionIcons } from './mention/hydrateIcons';
import { templateReferencesCss } from '../templates/editorStyles';
import RowAction from './RowAction';
import useCollectionFields from '../hooks/useCollectionFields';
import {
	TEMPLATE_KIND_ROW,
	deleteTemplate,
	duplicateTemplate,
	reorderTemplates,
	setTemplateDefault,
	sortMenuTemplates,
	useTemplates,
} from '../templates';

const TABLE_LAYOUT = { density: 'compact' };
// A template's property references read as in its editor.
const EXCERPT_REFERENCES_CSS = templateReferencesCss(
	'.cortext-templates-list__excerpt'
);
const DEFAULT_LAYOUTS = { table: { layout: TABLE_LAYOUT } };

function templateTitle( template ) {
	return template.title || __( 'Untitled template', 'cortext' );
}

// The blank document ends the list, as in the New menus. It can't be edited,
// moved or removed, and it is the default while no template is.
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
 * to create a document from them, edit, duplicate and delete them. The modal
 * and the templates page both show it.
 *
 * @param {Object}   props
 * @param {string}   props.kind           Template kind, page or row.
 * @param {?number}  props.collectionId   Collection, for row templates.
 * @param {Function} props.onEdit         Called with a template id to open it.
 * @param {Function} props.onUse          Called with a template to create a
 *                                        document from it, or with null for a
 *                                        blank one.
 * @param {?string}  props.error          A failed create, from the caller.
 * @param {Function} props.onDismissError Clears `error`.
 */
export default function TemplatesList( {
	kind,
	collectionId = null,
	onEdit,
	onUse,
	error: createError = null,
	onDismissError,
} ) {
	const isRow = kind === TEMPLATE_KIND_ROW;
	const { templates, isResolving } = useTemplates( { kind, collectionId } );
	const defaultTemplate = templates.find(
		( template ) => template.is_default
	);
	// The templates in the order the New menus list them. After a drop, the
	// list shows the order it asked for until the reloaded templates bring it;
	// if saving fails, the drag puts the old order back.
	const [ pendingOrder, setPendingOrder ] = useState( null );
	const isSavingOrderRef = useRef( false );
	const ordered = useMemo(
		() => pendingOrder ?? sortMenuTemplates( templates ),
		[ pendingOrder, templates ]
	);
	useEffect( () => {
		if ( ! isSavingOrderRef.current ) {
			setPendingOrder( null );
		}
	}, [ templates ] );
	const saveOrder = useCallback( async ( next ) => {
		isSavingOrderRef.current = true;
		try {
			await reorderTemplates( next );
		} finally {
			isSavingOrderRef.current = false;
		}
	}, [] );
	const wrapperRef = useRef( null );
	// One document per click: a second click while the first is being
	// created does nothing.
	const isUsingRef = useRef( false );
	const createFromItem = useCallback(
		async ( item ) => {
			if ( isUsingRef.current ) {
				return;
			}
			isUsingRef.current = true;
			try {
				await onUse( item.isBlank ? null : item );
			} finally {
				isUsingRef.current = false;
			}
		},
		[ onUse ]
	);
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
				enableSorting: false,
				enableGlobalSearch: true,
				getValue: ( { item } ) => templateTitle( item ),
				render: ( { item } ) => (
					// Like a collection's title cell with Open: the text, then
					// the actions, centered on the row. Use comes last, so it
					// lines up on the blank document too.
					<span className="cortext-templates-list__name">
						<span className="cortext-templates-list__text">
							<span className="cortext-templates-list__heading">
								{ item.isBlank ? (
									<span className="cortext-templates-list__blank">
										{ templateTitle( item ) }
									</span>
								) : (
									<Button
										className="cortext-templates-list__title"
										variant="link"
										onClick={ () => onEdit( item.id ) }
									>
										{ templateTitle( item ) }
									</Button>
								) }
								{ item.is_default ? (
									<Badge>
										{ __( 'Default', 'cortext' ) }
									</Badge>
								) : null }
							</span>
							{ item.excerpt ? (
								<span
									className="cortext-templates-list__excerpt"
									// Markup the server cleaned, keeping
									// only the inline tokens.
									dangerouslySetInnerHTML={ {
										__html: item.excerpt,
									} }
								/>
							) : null }
						</span>
						<span className="cortext-templates-list__row-actions">
							{ item.isBlank ? null : (
								<RowAction
									icon={ pencil }
									label={ sprintf(
										/* translators: %s: template title. */
										__( 'Edit “%s”', 'cortext' ),
										templateTitle( item )
									) }
									onClick={ () => onEdit( item.id ) }
								>
									{ __( 'Edit', 'cortext' ) }
								</RowAction>
							) }
							<RowAction
								icon={ addCard }
								label={ sprintf(
									/* translators: %s: template title. */
									__( 'Use “%s”', 'cortext' ),
									templateTitle( item )
								) }
								onClick={ () => createFromItem( item ) }
							>
								{ __( 'Use', 'cortext' ) }
							</RowAction>
						</span>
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
				enableSorting: false,
				getValue: ( { item } ) => item.modified ?? '',
				render: ( { item } ) => editedAgo( item ),
			},
		],
		[ createFromItem, fieldLabels, onEdit ]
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
		return [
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
	}, [ defaultTemplate, onEdit ] );

	// The rows go in menu order, so the list has no sorting; the blank
	// document closes the last page.
	const { shown, data, paginationInfo } = useMemo( () => {
		const filtered = filterSortAndPaginate( ordered, view, viewFields );
		const blank = blankDocument( templates );
		const isLastPage =
			view.page >= ( filtered.paginationInfo.totalPages || 1 );
		return {
			shown: filtered.data,
			data:
				isLastPage && matchesSearch( blank, view.search )
					? [ ...filtered.data, blank ]
					: filtered.data,
			paginationInfo: filtered.paginationInfo,
		};
	}, [ ordered, templates, view, viewFields ] );

	// A collection's mention in a template's start shows its icon, as on
	// published pages.
	useEffect( () => {
		hydrateMentionIcons( wrapperRef.current );
	}, [ data ] );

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
				<div ref={ wrapperRef } className="cortext-templates-list">
					<style>{ EXCERPT_REFERENCES_CSS }</style>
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
					<DataViewRowReorder
						wrapperRef={ wrapperRef }
						view={ view }
						onChangeView={ setView }
						rows={ shown }
						data={ ordered }
						mutateRows={ setPendingOrder }
						onReorder={ saveOrder }
						overlayInBody
						failedMessage={ __(
							"Couldn't move the template.",
							'cortext'
						) }
					/>
				</div>
			) }
		</>
	);
}
