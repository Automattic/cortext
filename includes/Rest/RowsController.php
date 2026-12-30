<?php
/**
 * REST endpoint for the `rows view` of `crtxt_document`: the filtered, sorted,
 * paged listing the workspace consumes when rendering a DataView.
 *
 * Rows themselves are plain `crtxt_document` posts with a `crtxt_trait`
 * term pointing at their collection. Their CRUD goes through core REST
 * (`/wp/v2/crtxt_documents/...`), with relation reverse pointers and sidecar
 * cache maintained from `Document` hooks. This controller only owns the
 * power-query read endpoint because core REST cannot express server-side
 * calculations, manual sort, or field projection.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\DataView;
use Cortext\Block\PublicViewFields;
use Cortext\Block\PublishedView;
use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\Fields\DateValue;
use Cortext\Fields\FieldDefaults;
use Cortext\Fields\FieldTypeConverter;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\Fields\OptionGroups;
use Cortext\Fields\OptionOrder;
use Cortext\Fields\UniqueIdField;
use Cortext\FieldValues\FieldValueReadQuery;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\FieldValues\RelativeDate;
use Cortext\FieldValues\TextValue;
use Cortext\FieldValues\UrlTitle;
use Cortext\Mention\People;
use Cortext\Formula\LiveValues;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentLastEditor;
use Cortext\PostType\Field;
use Cortext\PostType\PublishedOnPages;
use Cortext\Relations;
use Cortext\Runtime\Features;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;
use WP_Post;
use WP_Query;
use WP_REST_Request;
use WP_REST_Response;
use WP_User;

final class RowsController {

	/**
	 * Stands for the related documents' titles where a rollup's target field
	 * id goes, since no field holds them.
	 */
	private const TITLE_TARGET_ID = -1;

	private const NAMESPACE                   = 'cortext/v1';
	private const COUNT_CALCULATIONS          = array(
		'count',
		'countValues',
		'countUnique',
		'empty',
		'notEmpty',
	);
	private const PRESENCE_COUNT_CALCULATIONS = array( 'count', 'empty', 'notEmpty' );
	private const BOOLEAN_COUNT_CALCULATIONS  = array( 'count' );
	private const PERCENT_CALCULATIONS        = array( 'percentEmpty', 'percentNotEmpty' );
	private const NUMBER_CALCULATIONS         = array(
		'sum',
		'average',
		'median',
		'min',
		'max',
		'range',
	);
	private const NUMBER_TYPES                = array( 'number', 'integer' );
	private const DATE_TYPES                  = array( 'date', 'datetime' );
	private const BOOLEAN_TYPES               = array( 'boolean', 'checkbox' );
	private const MULTI_VALUE_TYPES           = array( 'array', 'multiselect' );
	private const SCALAR_COUNT_TYPES          = array(
		'title',
		'text',
		'email',
		'phone',
		'url',
		'select',
		'number',
		'integer',
		'date',
		'datetime',
	);

	/**
	 * Formatting contexts cached for the lifetime of each core REST request.
	 *
	 * @var \WeakMap<WP_REST_Request,array<int,RowFormatContext>>
	 */
	private \WeakMap $rest_prepare_format_contexts;

	/**
	 * Published view each request names, in a list of one, null when it names
	 * none.
	 *
	 * @var \WeakMap<WP_REST_Request,array{0:?array}>
	 */
	private \WeakMap $published_views;

	public function __construct() {
		$this->rest_prepare_format_contexts = new \WeakMap();
		$this->published_views              = new \WeakMap();
	}

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		// Add hydrated relations and rollups to the unified document REST
		// response. Peek/modal panes fetch rows with `useEntityRecord`;
		// without this hook, relation meta is still raw stored IDs and
		// rollups are missing. The filter only acts when the document has
		// trait membership (i.e. it is a row).
		add_filter(
			'rest_prepare_' . Document::POST_TYPE,
			array( $this, 'filter_rest_prepare_row' ),
			10,
			3
		);
		// A revision preview shows the revision's relations, files and people,
		// which display titles, file details and names rather than stored IDs.
		register_rest_field(
			Document::POST_TYPE . '-revision',
			'cortext_hydrated_meta',
			array(
				'get_callback' => function ( array $revision ): array {
					// `_fields` requests may leave `parent` out; `id` is always there.
					return $this->revision_hydrated_meta( (int) $revision['id'], (int) wp_get_post_parent_id( (int) $revision['id'] ) );
				},
				'schema'       => array(
					'type'    => 'object',
					'context' => array( 'edit' ),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/rows',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_rows' ),
					'permission_callback' => array( $this, 'can_read' ),
					'args'                => array(
						'trait'              => array(
							'type'     => 'integer',
							'required' => true,
						),
						'page'               => array(
							'type'    => 'integer',
							'default' => 1,
							'minimum' => 1,
						),
						'per_page'           => array(
							'type'              => 'integer',
							'default'           => 25,
							'validate_callback' => array( $this, 'validate_per_page_param' ),
						),
						'shape'              => array(
							'type'    => 'string',
							'default' => 'full',
							'enum'    => array( 'full', 'ids' ),
						),
						'search'             => array(
							'type'    => 'string',
							'default' => '',
						),
						'sort'               => array(
							'type'       => 'object',
							'default'    => null,
							'properties' => array(
								'field'     => array( 'type' => 'string' ),
								'direction' => array(
									'type' => 'string',
									'enum' => array( 'asc', 'desc' ),
								),
								// More sorts, each for the documents the ones
								// before it leave tied.
								'then'      => array(
									'type'  => 'array',
									'items' => array(
										'type'       => 'object',
										'properties' => array(
											'field'     => array( 'type' => 'string' ),
											'direction' => array(
												'type' => 'string',
												'enum' => array( 'asc', 'desc' ),
											),
										),
									),
								),
							),
						),
						// Grouped views order rows by the grouped field before the sort.
						'group'              => array(
							'type'       => 'object',
							'default'    => null,
							'properties' => array(
								'field'       => array( 'type' => 'string' ),
								'direction'   => array(
									'type' => 'string',
									'enum' => array( 'asc', 'desc' ),
								),
								// How dates, text and a Status gather, see RowsGroups.
								'granularity' => array( 'type' => 'string' ),
								// Ranges of numbers.
								'range'       => array(
									'type'       => 'object',
									'properties' => array(
										'start' => array( 'type' => 'number' ),
										'end'   => array( 'type' => 'number' ),
										'size'  => array( 'type' => 'number' ),
									),
								),
							),
						),
						'filters'            => array(
							'type'    => 'array',
							'default' => array(),
						),
						// In a collection with sub-items, lists only what sits
						// under these parents: 0 for the top level, or document
						// IDs for their sub-items. Each row names its `parent`.
						// The order, the pages and the total run across all of
						// them. Without it every level comes back. Calculations
						// cover the same documents the request lists.
						'parent'             => array(
							'type'     => 'array',
							'items'    => array(
								'type'    => 'integer',
								'minimum' => 0,
							),
							'maxItems' => 100,
						),
						'include'            => array(
							'type'              => 'array',
							'default'           => array(),
							'items'             => array( 'type' => 'integer' ),
							'sanitize_callback' => array( $this, 'sanitize_include_param' ),
							'validate_callback' => array( $this, 'validate_include_param' ),
						),
						'fields'             => array(
							'type'    => 'array',
							'default' => null,
							'items'   => array( 'type' => 'string' ),
						),
						'calculations'       => array(
							'type'       => 'object',
							'default'    => array(),
							'properties' => array(),
						),
						'context'            => array(
							'type'    => 'string',
							'default' => 'edit',
							'enum'    => array( 'view', 'edit' ),
						),
						// A view whose sort, grouping and filters apply, so a
						// caller paints a collection in one request: the slug
						// of one of the collection's saved views (`*`, which no
						// slug can be, or an unknown slug picks the first, and
						// the response carries the view), or a view's `sort`,
						// `groupBy` and `filters`.
						'view'               => array(
							'type'    => array( 'string', 'object' ),
							'default' => '',
						),
						// The published view a visitor's request is for, see
						// PublishedView. It decides the rows and what they
						// carry.
						PublishedView::PARAM => array(
							'type'    => 'string',
							'default' => '',
						),
						// A board's columns, or a calendar's days, in place of
						// a page of rows. Each row says its `position` in the
						// view, and `total` still counts every one.
						'columns'            => RowsColumns::arg(),
						'days'               => RowsDays::arg(),
					),
				),
			)
		);
	}

	/**
	 * Permission gate for the rows endpoint.
	 *
	 * `context=edit` is the default editor path and requires
	 * `Document::CAPABILITY` plus read access to the collection. A
	 * collection's rows are readable by whoever can read the collection.
	 * `context=view` is for published pages: anyone may read the rows of a view
	 * a page shows, named by the token the page got, see PublishedView.
	 *
	 * @param WP_REST_Request $request Full request object.
	 * @return bool|WP_Error
	 */
	public function can_read( WP_REST_Request $request ) {
		$collection_id = (int) $request->get_param( 'trait' );
		$collection    = $this->validate_collection( $collection_id );
		if ( $collection instanceof WP_Error ) {
			return $collection;
		}

		if ( 'edit' === $request['context'] ) {
			if ( ! current_user_can( Document::CAPABILITY ) ) {
				return new WP_Error(
					'rest_forbidden_context',
					__( 'Sorry, you are not allowed to edit posts in this post type.', 'cortext' ),
					array( 'status' => rest_authorization_required_code() )
				);
			}

			if ( ! current_user_can( 'read_post', $collection_id ) ) {
				return new WP_Error(
					'rest_forbidden',
					__( 'Sorry, you are not allowed to read this collection.', 'cortext' ),
					array( 'status' => rest_authorization_required_code() )
				);
			}

			return true;
		}

		if ( 'publish' !== $collection->post_status ) {
			return new WP_Error(
				'cortext_collection_not_public',
				__( 'Collection is not public.', 'cortext' ),
				array( 'status' => rest_authorization_required_code() )
			);
		}

		$published = $this->published_view( $request );
		if ( null === $published ) {
			return new WP_Error(
				'cortext_invalid_published_view',
				__( 'This saved view is not valid for this collection.', 'cortext' ),
				array( 'status' => 403 )
			);
		}

		// The collection's own page signs its views once the reader enters
		// the password.
		if (
			post_password_required( $collection )
			&& ! current_user_can( Document::CAPABILITY )
			&& $collection_id !== $published['source']
		) {
			return new WP_Error(
				'cortext_collection_password_required',
				__( 'This collection needs a password.', 'cortext' ),
				array( 'status' => rest_authorization_required_code() )
			);
		}

		return true;
	}

	/**
	 * Returns paginated, sortable, filterable rows for a collection.
	 *
	 * @param WP_REST_Request $request Full request object.
	 * @return WP_REST_Response|WP_Error
	 */
	public function get_rows( WP_REST_Request $request ) {
		$collection_id = (int) $request->get_param( 'trait' );

		$collection = $this->validate_collection( $collection_id );
		if ( is_wp_error( $collection ) ) {
			return $collection;
		}

		$is_edit = 'edit' === (string) $request->get_param( 'context' );
		$shape   = (string) $request->get_param( 'shape' );
		if ( 'ids' === $shape && ! $is_edit ) {
			return new WP_Error(
				'cortext_rows_ids_shape_requires_edit_context',
				__( 'The ID-only response shape requires edit context.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$published = $is_edit ? null : $this->published_view( $request );
		if ( ! $is_edit && ( null === $published || $this->asks_for_more_than_a_page( $request ) ) ) {
			return new WP_Error(
				'cortext_rows_param_requires_edit_context',
				__( 'Search, filters, calculations and unsaved views need edit context.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$field_ids     = Document::collection_field_ids( $collection->ID );
		$row_query     = new RowsFilterQuery( ! $is_edit, $published['author'] ?? 0 );
		$field_schema  = $row_query->field_schema_for( $collection_id );
		$filter_schema = $field_schema;
		$public_keys   = null;
		if ( null !== $published ) {
			// Everything but the page comes from the view, and the rows carry
			// only the properties it shows.
			$public_keys = $published['keys'];
			$field_ids   = array_values(
				array_filter(
					$field_ids,
					static fn( int $field_id ): bool => isset( $public_keys[ "field-{$field_id}" ] )
				)
			);
			$prepared    = PublishedViewFilters::prepare( $published['view']['filters'] ?? array(), $field_schema );

			$filter_schema = $prepared['schema'];
			$group_by      = $published['view']['groupBy'] ?? null;
			$request->set_param( 'filters', $prepared['filters'] );
			$request->set_param( 'sort', DataView::server_order( $published['view']['sort'] ?? null, $field_schema ) );
			$request->set_param( 'group', isset( $public_keys[ $group_by['field'] ?? '' ] ) ? RowsGroups::from_view( $group_by, $field_schema ) : null );
		}

		// How documents nest is one more thing only some views show.
		$shows_hierarchy = null === $public_keys || isset( $public_keys[ PublicViewFields::SUB_ITEMS ] );

		$requested_fields    = $request->get_param( 'fields' );
		$formatted_field_ids = is_array( $requested_fields )
			? $this->filter_requested_field_ids( $requested_fields, $field_ids )
			: $field_ids;
		$collection_view     = null;
		if ( ! in_array( $request->get_param( 'view' ), array( null, '' ), true ) ) {
			list( $collection_view, $filter_schema ) = $this->apply_collection_view( $request, $collection_id, $field_schema );
			$row_query->match_nothing_for_unreadable_filters();
		}
		if ( null !== $published ) {
			$this->place_as_published( $request, $published['view'], $collection_id );
		}
		$columns = RowsColumns::from_request( $request->get_param( 'columns' ), $field_schema );
		$days    = RowsDays::from_request( $request->get_param( 'days' ), $field_schema );
		if ( is_wp_error( $days ) ) {
			return $days;
		}
		$is_placed = null !== $columns || null !== $days;
		if ( $is_placed ) {
			$request->set_param( 'group', null );
		} elseif ( null !== $request->get_param( 'columns' ) || null !== $request->get_param( 'days' ) ) {
			return new WP_Error(
				'cortext_rows_cannot_be_placed',
				__( 'This property can’t place documents.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		$fields = $this->field_definitions( $field_ids, $field_schema );

		$calculation_requests = $this->validated_calculations(
			$request->get_param( 'calculations' ),
			$field_schema
		);
		if ( is_wp_error( $calculation_requests ) ) {
			return $calculation_requests;
		}

		// If `include` was sent but sanitizes to an empty list, return no rows.
		// Falling through would return page 1 of the collection, which is not
		// what the caller asked for. The picker does not send empty ID lists,
		// but future callers might.
		$query_params = $request->get_query_params();
		if ( array_key_exists( 'include', $query_params ) && count( (array) $request->get_param( 'include' ) ) === 0 ) {
			if ( 'ids' === $shape ) {
				$response = array(
					'ids'        => array(),
					'total'      => 0,
					'totalPages' => 0,
				);
				if ( count( $calculation_requests ) > 0 ) {
					$response['calculations'] = $this->calculate_rows(
						array(),
						$calculation_requests,
						$field_schema
					);
				}
				return new WP_REST_Response( $response, 200 );
			}

			$response = array(
				'rows'       => array(),
				'total'      => 0,
				'totalPages' => 0,
			)
				+ ( $is_edit ? array( 'collection' => $this->collection_definition( $collection ) ) : array() )
				+ array( 'fields' => $fields );
			if ( null !== $collection_view ) {
				$response['view'] = $collection_view;
			}
			if ( count( $calculation_requests ) > 0 ) {
				$response['calculations'] = $this->calculate_rows(
					array(),
					$calculation_requests,
					$field_schema
				);
			}
			return $this->with_public_cache_headers( new WP_REST_Response( $response, 200 ), $request );
		}

		$sort_validation = $row_query->validate_sort(
			$request->get_param( 'sort' ),
			$field_schema,
			$collection_id
		);
		if ( is_wp_error( $sort_validation ) ) {
			return $sort_validation;
		}

		$group = RowsGroups::from_view( $request->get_param( 'group' ), $field_schema );
		if ( null === $group ) {
			// Only `manual`, which every view may ask for, means no groups.
			$group_validation = $row_query->validate_sort( $request->get_param( 'group' ), array_intersect_key( $field_schema, array( 'manual' => true ) ), $collection_id );
			if ( is_wp_error( $group_validation ) ) {
				return $group_validation;
			}
		}

		$row_statuses = $this->row_statuses_for_request( $collection_id, $request );

		// Formulas that change over time are calculated for the reader outside
		// the editor, and in it when they use a collection the reader can't
		// read. Filters, sorting and grouping then use those values.
		$live         = $is_edit ? LiveValues::for_editor( $field_ids ) : new LiveValues();
		$live_filters = false;
		$row_query->replace_clauses_with(
			function ( string $field_key, array $clause ) use ( $collection_id, $row_statuses, $live, &$live_filters ): ?array {
				$is_rollup = 'rollup' === $this->field_type_of_key( $field_key );
				if ( $is_rollup && Relations::reads_hidden_collection( $this->field_id_from_key( $field_key ) ) ) {
					// Whichever way they ask, the answer would tell about
					// documents this reader can't see.
					return RowsFilterQuery::nothing_clause();
				}
				// On a published page a filter is its author's, who saw every
				// document a rollup counts.
				$value_of = $this->calculated_value_reader( $field_key, $live, false );
				if ( null === $value_of ) {
					return null;
				}
				$live_filters = true;
				return $this->calculated_filter_clause( $collection_id, $row_statuses, $value_of, $clause );
			}
		);

		$filters    = $row_query->resolve_filters( $request->get_param( 'filters' ), $field_schema );
		$filter_sql = $row_query->compile_filters(
			$filters,
			$filter_schema,
			$collection_id
		);
		if ( is_wp_error( $filter_sql ) ) {
			return $filter_sql;
		}

		$search = (string) $request->get_param( 'search' );
		// Search reads stored text, so it leaves those formulas out.
		$search_schema = null === $live ? $field_schema : array_filter(
			$field_schema,
			fn( string $key ): bool => ! $this->field_key_is_volatile_formula( $key ),
			ARRAY_FILTER_USE_KEY
		);
		$search_where  = $row_query->compile_search( $search, $search_schema );
		$where_parts   = array_values( array_filter( array( $filter_sql['where'], $search_where ) ) );

		$row_statuses = $this->row_statuses_for_request( $collection_id, $request );

		// A collection with sub-items lists what sits under the parents the
		// request names. Lookups by ID return the rows asked for, wherever
		// they sit.
		$has_include     = array_key_exists( 'include', $query_params );
		$parent_ids      = $has_include || ! $shows_hierarchy ? array() : (array) $request->get_param( 'parent' );
		$parent_field_id = count( $parent_ids ) === 0 ? 0 : SubItems::parent_field_id( $collection_id );
		$level           = $parent_field_id > 0
			? array(
				'field_id'   => $parent_field_id,
				'parent_ids' => $parent_ids,
			)
			: null;
		if ( null !== $level ) {
			global $wpdb;
			$where_parts[] = SubItems::level_where( $wpdb->posts, $level['field_id'], $level['parent_ids'], $row_statuses );
		}
		$where_sql = count( $where_parts ) > 0 ? '( ' . implode( ' AND ', $where_parts ) . ' )' : '';

		// tech-debt.md#td-formula-materialized-values: volatile formula sort/filter reads materialized meta.
		if ( $is_edit && null === $live && $this->query_needs_volatile_formula_materialization( $collection_id, $request ) ) {
			FormulaMaterializer::recompute_collection( $collection_id );
		}

		// The field-value index knows properties by their current type and
		// holds stored values only, so filters from an older type, live filters,
		// sorting and grouping, and search next to them, read through the
		// postmeta query.
		$skip_index = $live_filters || $filter_schema !== $field_schema || ( null !== $live && '' !== $search );
		$page_ids   = null;
		$row_groups = array();
		$placed     = array();
		$positions  = array();
		$gathers    = RowsGroups::gathers( $group, $field_schema );
		$orders     = $this->calculated_orders( $gathers ? null : $group, $request->get_param( 'sort' ), $field_schema, $live, ! $is_edit );
		if ( $is_placed || $gathers || count( $orders ) > 0 ) {
			$failed       = null;
			$matching_ids = function ( mixed $sort ) use ( $request, $row_query, $field_schema, $where_sql, $filter_sql, $collection_id, $row_statuses, $search, &$failed ): array {
				$all = clone $request;
				$all->set_param( 'sort', $sort );
				$all->set_param( 'group', null );
				$all->set_param( 'page', 1 );
				$all->set_param( 'per_page', -1 );
				$query = $this->run_rows_query_fallback( $all, $row_query, $field_schema, $where_sql, $filter_sql, $collection_id, $row_statuses, $search, 'ids' );
				if ( is_wp_error( $query ) ) {
					$failed = $query;
					return array();
				}
				return array_map( 'intval', $query->posts );
			};
			$ids          = count( $orders ) > 0
				? $this->ids_in_calculated_order( $collection_id, $orders, $matching_ids )
				: $matching_ids( $request->get_param( 'sort' ) );
			if ( null !== $failed ) {
				return $failed;
			}
			$total = count( $ids );
			if ( $gathers ) {
				$calculated = $this->calculated_values( $group['field'], $collection_id, $ids, $live, ! $is_edit );
				$row_groups = ( new RowsGroups( $group, $field_schema[ $group['field'] ], $collection_id, ! $is_edit ) )->places( $ids, $calculated );
				$ids        = array_column( $row_groups, 0 );
				if ( 'ids' === $shape ) {
					$ids = array_values( array_unique( $ids ) );
				}
			}
			// A row in several groups takes a place in each, so there can be
			// more pages than the rows in the total fill.
			$per_page    = max( 1, (int) $request->get_param( 'per_page' ) );
			$offset      = ( max( 1, (int) $request->get_param( 'page' ) ) - 1 ) * $per_page;
			$total_pages = (int) ceil( count( $ids ) / $per_page );
			$page_ids    = array_slice( $ids, $offset, $per_page );
			$row_groups  = array_slice( $row_groups, $offset, $per_page );
			if ( $is_placed ) {
				if ( null !== $columns ) {
					$placed = $columns->part( $ids );
				} else {
					$date_key = $days->field['key'];
					$values   = $this->calculated_values( $date_key, $collection_id, $ids, $live, ! $is_edit ) ?? RowsGroups::stored_values( $date_key, $collection_id );
					$placed   = $days->part( $ids, $values, RowsFilterQuery::sort_list( $request->get_param( 'sort' ) ), $is_edit );
				}
				$total_pages = 1;
				$page_ids    = $placed['ids'];
				$positions   = array_flip( $ids );
				unset( $placed['ids'] );
			}
		}

		if ( 'ids' === $shape ) {
			$ids_result = null !== $page_ids || $skip_index ? null : ( new FieldValueReadQuery() )->query_row_ids(
				$collection_id,
				$field_schema,
				$filters,
				$request->get_param( 'sort' ),
				$search,
				$has_include,
				(int) $request->get_param( 'page' ),
				(int) $request->get_param( 'per_page' ),
				$row_statuses,
				$request->get_param( 'group' ),
				$level
			);

			if ( null !== $page_ids ) {
				$ids = $page_ids;
			} elseif ( null !== $ids_result ) {
				$ids         = $ids_result['ids'];
				$total       = $ids_result['total'];
				$total_pages = $ids_result['totalPages'];
			} else {
				$query = $this->run_rows_query_fallback(
					$request,
					$row_query,
					$field_schema,
					$where_sql,
					$filter_sql,
					$collection_id,
					$row_statuses,
					$search,
					'ids'
				);
				if ( is_wp_error( $query ) ) {
					return $query;
				}

				$ids         = array_map( 'intval', (array) $query->posts );
				$total       = (int) $query->found_posts;
				$total_pages = (int) $query->max_num_pages;
			}

			$response = array(
				'ids'        => $ids,
				'total'      => $total,
				'totalPages' => $total_pages,
			);

			// Calculations cover the whole filter and search scope, not the
			// current page, so both response shapes compute the same values.
			if ( count( $calculation_requests ) > 0 ) {
				$response['calculations'] = $this->calculations_for_scope(
					$request,
					$calculation_requests,
					$collection_id,
					$row_statuses,
					$row_query,
					$field_schema,
					$where_sql,
					$filter_sql['join'],
					$live
				);
				if ( is_wp_error( $response['calculations'] ) ) {
					return $response['calculations'];
				}
			}

			return new WP_REST_Response( $response, 200 );
		}

		// Keep row-formatting metadata local to this rows response. Passing the
		// context through the helpers avoids stale state in CLI and test runs.
		$ctx                 = new RowFormatContext();
		$ctx->field_types    = $this->field_types_map( $formatted_field_ids );
		$ctx->person_avatars = $this->person_avatars_for( $request );
		$ctx->guest_emails   = $is_edit && current_user_can( 'edit_post', $collection_id );
		$ctx->public_view    = ! $is_edit;
		$ctx->live_formulas  = $live;
		$multi_field_ids     = $this->multi_value_field_ids_from( $ctx->field_types );

		if ( null !== $page_ids ) {
			_prime_post_caches( $page_ids, false, true );
			$posts = array_map( 'get_post', array_values( array_unique( $page_ids ) ) );
		} else {
			$sidecar_result = $skip_index ? null : ( new FieldValueReadQuery() )->query_rows(
				$collection_id,
				$field_schema,
				$filters,
				$request->get_param( 'sort' ),
				$search,
				$has_include,
				(int) $request->get_param( 'page' ),
				(int) $request->get_param( 'per_page' ),
				$row_statuses,
				$request->get_param( 'group' ),
				$level
			);

			if ( null !== $sidecar_result ) {
				$posts       = $sidecar_result['posts'];
				$total       = $sidecar_result['total'];
				$total_pages = $sidecar_result['totalPages'];
			} else {
				$query = $this->run_rows_query_fallback(
					$request,
					$row_query,
					$field_schema,
					$where_sql,
					$filter_sql,
					$collection_id,
					$row_statuses,
					$search
				);
				if ( is_wp_error( $query ) ) {
					return $query;
				}

				$posts       = $query->posts;
				$total       = (int) $query->found_posts;
				$total_pages = (int) $query->max_num_pages;
			}
		}

		// Prime related rows once before formatting. Relation chips need post
		// objects, and rollups and formulas reading a relation need post meta.
		$related_ids = $this->collect_related_row_ids( $posts, $formatted_field_ids, $ctx );
		if ( count( $related_ids ) > 0 ) {
			_prime_post_caches( $related_ids, false, true );
		}

		// Uploaded icons, for the rows and the documents their chips name.
		DocumentIdentity::prime_icon_images( array_merge( wp_list_pluck( $posts, 'ID' ), $related_ids ) );

		// Live values aren't stored, so those reads don't write.
		if ( null === $live ) {
			FormulaMaterializer::recompute_posts( $collection_id, $posts );
		}

		if ( $shows_hierarchy ) {
			$hierarchy         = SubItems::hierarchy_for_rows(
				array_map( static fn( WP_Post $post ): int => (int) $post->ID, $posts ),
				$collection_id,
				$row_statuses
			);
			$ctx->parent_ids   = $hierarchy['parents'];
			$ctx->child_counts = $hierarchy['child_counts'];
		}

		// Prime the user object cache once before mapping rows so per-row
		// display name lookups in format_row hit the cache instead of
		// running N+1 queries.
		$this->prime_user_cache( $posts, $ctx );

		$rows = array_map(
			function ( WP_Post $post ) use ( $formatted_field_ids, $multi_field_ids, $ctx, $public_keys ) {
				return $this->format_row( $post, $formatted_field_ids, $multi_field_ids, $ctx, $public_keys );
			},
			$posts
		);
		if ( count( $row_groups ) > 0 ) {
			$rows_by_id = array_column( $rows, null, 'id' );
			$rows       = array_map( static fn( array $place ): array => $rows_by_id[ $place[0] ] + array( 'group' => $place[1] ), $row_groups );
		}

		if ( $is_placed ) {
			$rows = array_map( static fn( array $row ): array => $row + array( 'position' => $positions[ $row['id'] ] ), $rows );
		}

		$response = array(
			'rows'       => $rows,
			'total'      => $total,
			'totalPages' => $total_pages,
		)
			+ $placed
			+ ( $is_edit ? array( 'collection' => $this->collection_definition( $collection ) ) : array() )
			+ array( 'fields' => $fields );
		if ( null !== $collection_view ) {
			$response['view'] = $collection_view;
		}

		if ( count( $calculation_requests ) > 0 ) {
			$response['calculations'] = $this->calculations_for_scope(
				$request,
				$calculation_requests,
				$collection_id,
				$row_statuses,
				$row_query,
				$field_schema,
				$where_sql,
				$filter_sql['join'],
				$live
			);
			if ( is_wp_error( $response['calculations'] ) ) {
				return $response['calculations'];
			}
		}

		return $this->with_public_cache_headers( new WP_REST_Response( $response, 200 ), $request );
	}

	/**
	 * The published view a visitor's request names, or null when it names none
	 * that's still published.
	 *
	 * @param WP_REST_Request $request Full request object.
	 * @return array{view:array,keys:array<string,true>,source:int}|null
	 */
	private function published_view( WP_REST_Request $request ): ?array {
		if ( ! isset( $this->published_views[ $request ] ) ) {
			$this->published_views[ $request ] = array(
				PublishedView::read( (string) $request->get_param( PublishedView::PARAM ), (int) $request->get_param( 'trait' ) ),
			);
		}
		return $this->published_views[ $request ][0];
	}

	/**
	 * Places a visitor's rows by the property of the published view, whatever
	 * the request says. It only picks which part of a column to bring, or
	 * which days.
	 *
	 * @param WP_REST_Request $request       Full request object.
	 * @param array           $view          Published view.
	 * @param int             $collection_id Collection post ID.
	 */
	private function place_as_published( WP_REST_Request $request, array $view, int $collection_id ): void {
		$field_ids = Document::collection_field_ids( $collection_id );
		$columns   = $request->get_param( 'columns' );
		$days      = $request->get_param( 'days' );
		if ( null !== $columns ) {
			$request->set_param(
				'columns',
				PublicViewFields::board_columns( $view, $field_ids ) + array_intersect_key(
					$columns,
					array(
						'only' => true,
						'from' => true,
						'size' => true,
					)
				)
			);
		}
		if ( null !== $days ) {
			$request->set_param( 'days', array( 'field' => PublicViewFields::calendar_date( $view, $field_ids ) ) + $days );
		}
	}

	/**
	 * Whether a request asks for something other than a page of rows, or of a
	 * row's sub-items. A published view takes nothing else from a visitor.
	 *
	 * @param WP_REST_Request $request Full request object.
	 */
	private function asks_for_more_than_a_page( WP_REST_Request $request ): bool {
		foreach ( array( 'search', 'filters', 'sort', 'group', 'calculations', 'view', 'include', 'fields' ) as $param ) {
			if ( ! empty( $request->get_param( $param ) ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Swaps in the sort, grouping and filters of a view, as it was saved. A
	 * sort or grouping its properties no longer take is left out, and filters
	 * from before a property changed type still run.
	 *
	 * @param WP_REST_Request $request       Full request object.
	 * @param int             $collection_id Collection post ID.
	 * @param array           $schema        Field schema from RowsFilterQuery::field_schema_for().
	 * @return array{0:array{slug:string,title:string,view:array}|null,1:array} The saved view when asked for by
	 *         slug, and the schema its filters compile with.
	 */
	private function apply_collection_view( WP_REST_Request $request, int $collection_id, array $schema ): array {
		$asked = $request->get_param( 'view' );
		$entry = null;
		if ( is_array( $asked ) ) {
			$view = $asked;
		} else {
			$views = ViewConfig::for_collection( $collection_id )['view_list'];
			$entry = $views[0];
			foreach ( $views as $candidate ) {
				if ( $candidate['slug'] === $asked ) {
					$entry = $candidate;
					break;
				}
			}
			$view = $entry['view'];
		}

		$prepared = PublishedViewFilters::prepare( $view['filters'] ?? array(), $schema );
		$request->set_param( 'sort', DataView::server_order( $view['sort'] ?? null, $schema ) );
		$request->set_param( 'group', RowsGroups::from_view( $view['groupBy'] ?? null, $schema ) );
		$request->set_param( 'filters', $prepared['filters'] );
		return array( $entry, $prepared['schema'] );
	}

	/**
	 * Lets browsers and page caches keep a logged-out visitor's rows for a
	 * short while. Logged-in requests keep core's no-cache headers.
	 *
	 * @param WP_REST_Response $response Rows response.
	 * @param WP_REST_Request  $request  Full request object.
	 * @return WP_REST_Response
	 */
	private function with_public_cache_headers( WP_REST_Response $response, WP_REST_Request $request ): WP_REST_Response {
		if ( 'view' === $request->get_param( 'context' ) && ! is_user_logged_in() ) {
			// A view that moves with today shows other rows from midnight on.
			$response->header(
				'Cache-Control',
				RelativeDate::in_filters( $request->get_param( 'filters' ) ) || RowsGroups::moves_with_today( $request->get_param( 'group' ) )
					? 'public, max-age=' . min( 60, RelativeDate::seconds_left_today() )
					: 'public, max-age=60, stale-while-revalidate=300'
			);
		}
		return $response;
	}

	/**
	 * Checks that the given ID points to a valid, registered collection.
	 *
	 * @param int $collection_id Collection post ID.
	 * @return WP_Post|WP_Error
	 */
	private function validate_collection( int $collection_id ) {
		$collection = get_post( $collection_id );

		if ( ! $collection || ! Document::is_collection_post( $collection ) ) {
			return new WP_Error(
				'cortext_collection_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( Relations::trait_term_id_for_collection( $collection_id ) < 1 ) {
			return new WP_Error(
				'cortext_collection_not_registered',
				__( 'Collection mirror term is not registered.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return $collection;
	}

	/**
	 * Filters a requested `fields[]` list down to this collection's live fields.
	 *
	 * Saved views may send system columns or field IDs that no longer exist.
	 * `format_row` only accepts custom field IDs, so keep only live `field-<n>`
	 * keys.
	 *
	 * @param array $requested Raw `fields[]` request value.
	 * @param int[] $field_ids Collection field IDs.
	 * @return int[] Field IDs to format for each row.
	 */
	private function filter_requested_field_ids( array $requested, array $field_ids ): array {
		$available = array_flip( $field_ids );
		$kept      = array();
		foreach ( $requested as $entry ) {
			if ( ! is_string( $entry ) ) {
				continue;
			}
			if ( ! preg_match( '/^field-(\d+)$/', $entry, $matches ) ) {
				continue;
			}
			$id = (int) $matches[1];
			if ( isset( $available[ $id ] ) ) {
				$kept[ $id ] = $id;
			}
		}
		return array_values( $kept );
	}

	/**
	 * Translates REST params into WP_Query arguments.
	 *
	 * @param WP_REST_Request $request       Full request object.
	 * @param int             $collection_id Collection (trait) post ID.
	 * @param string[]        $row_statuses  Post statuses visible to this request.
	 * @return array
	 */
	private function build_query_args( WP_REST_Request $request, int $collection_id, array $row_statuses ): array {
		$args = array(
			'post_type'      => Document::POST_TYPE,
			'post_status'    => $row_statuses,
			'posts_per_page' => (int) $request->get_param( 'per_page' ),
			'paged'          => (int) $request->get_param( 'page' ),
		);

		$trait_term_id = Relations::trait_term_id_for_collection( $collection_id );
		if ( $trait_term_id > 0 ) {
			$args['tax_query'] = array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				array(
					'taxonomy' => TraitTaxonomy::TAXONOMY,
					'field'    => 'term_id',
					'terms'    => array( $trait_term_id ),
				),
			);
		}

		$include = (array) $request->get_param( 'include' );
		if ( count( $include ) > 0 ) {
			// The by-ID response is read as a Map<id, row>, not an ordered list.
			// Keep a stable ID order so callers do not start depending on the
			// order of the include array.
			$args['post__in'] = $include;
		}

		// RowsFilterQuery sets the ORDER BY of sorts and of the manual order,
		// which is in term_order. ID order is the fallback for a collection
		// without a term.
		$sorts           = RowsFilterQuery::sort_list( $request->get_param( 'sort' ) );
		$args['orderby'] = count( $sorts ) === 0 || 'manual' === $sorts[0]['field'] ? array( 'ID' => 'ASC' ) : 'none';

		return $args;
	}

	/**
	 * Runs a row query against postmeta when the field-value index cannot handle the request.
	 *
	 * Both response shapes share this path. Passing `ids` lets WP_Query skip
	 * post hydration.
	 *
	 * @param WP_REST_Request $request       REST request.
	 * @param RowsFilterQuery $row_query     Filter/sort SQL compiler.
	 * @param array           $field_schema  Field schema for the collection.
	 * @param string          $where_sql     Compiled filter/search WHERE clause.
	 * @param array           $filter_sql    Compiled filter SQL parts (join/where).
	 * @param int             $collection_id Collection (trait) post ID.
	 * @param string[]        $row_statuses  Post statuses visible to this request.
	 * @param string          $search        Raw REST search parameter.
	 * @param string          $fields        WP_Query `fields` value ('' or 'ids').
	 * @return WP_Query|WP_Error Error when the database fails the query, so a
	 *                           failure doesn't read as an empty collection.
	 */
	private function run_rows_query_fallback(
		WP_REST_Request $request,
		RowsFilterQuery $row_query,
		array $field_schema,
		string $where_sql,
		array $filter_sql,
		int $collection_id,
		array $row_statuses,
		string $search,
		string $fields = ''
	): WP_Query|WP_Error {
		global $wpdb;

		$query_args = $this->build_query_args( $request, $collection_id, $row_statuses );
		if ( '' !== $fields ) {
			$query_args['fields'] = $fields;
		}

		$scope = new RowsQueryScope(
			$row_query,
			$field_schema,
			$where_sql,
			$filter_sql['join'],
			$request->get_param( 'sort' ),
			$search,
			TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id ),
			$request->get_param( 'group' )
		);

		// Each query clears the last error, so check after every one.
		$query  = $scope->run( $query_args );
		$failed = '' !== $wpdb->last_error;

		// WP_Query skips the count when the page is empty, so a page past the
		// end reports 0 rows in total. Count on the first page instead, as
		// core's posts controller does, so the client can step back.
		if ( $query->found_posts < 1 && $query_args['paged'] > 1 ) {
			$count_query          = $scope->run(
				array_merge(
					$query_args,
					array(
						'paged'  => 1,
						'fields' => 'ids',
					)
				)
			);
			$query->found_posts   = $count_query->found_posts;
			$query->max_num_pages = $count_query->max_num_pages;
			$failed               = $failed || '' !== $wpdb->last_error;
		}

		return $failed ? self::rows_query_failed() : $query;
	}

	/**
	 * The error for a rows query the database failed, so a failure doesn't
	 * read as an empty collection.
	 */
	private static function rows_query_failed(): WP_Error {
		return new WP_Error(
			'cortext_rows_query_failed',
			__( "Couldn't load these documents.", 'cortext' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * Builds the unpaged query for table calculation totals.
	 *
	 * @param WP_REST_Request $request       Full request object.
	 * @param int             $collection_id Collection (trait) post ID.
	 * @param string[]        $row_statuses  Post statuses visible to this request.
	 * @return array
	 */
	private function build_calculation_query_args( WP_REST_Request $request, int $collection_id, array $row_statuses ): array {
		$args = array(
			'post_type'      => Document::POST_TYPE,
			'post_status'    => $row_statuses,
			'posts_per_page' => -1,
			'paged'          => 1,
			'no_found_rows'  => true,
			'orderby'        => array( 'ID' => 'ASC' ),
		);

		$trait_term_id = Relations::trait_term_id_for_collection( $collection_id );
		if ( $trait_term_id > 0 ) {
			$args['tax_query'] = array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				array(
					'taxonomy' => TraitTaxonomy::TAXONOMY,
					'field'    => 'term_id',
					'terms'    => array( $trait_term_id ),
				),
			);
		}

		$include = (array) $request->get_param( 'include' );
		if ( count( $include ) > 0 ) {
			$args['post__in'] = $include;
		}

		return $args;
	}

	/**
	 * Calculates footer totals over the current filter and search scope.
	 *
	 * Both response shapes share this path, so a paged request reports the same
	 * totals whether it asked for rows or for IDs.
	 *
	 * @param WP_REST_Request $request              Full request object.
	 * @param array           $calculation_requests Validated `field-id => operation` map.
	 * @param int             $collection_id        Collection (trait) post ID.
	 * @param string[]        $row_statuses         Post statuses visible to this request.
	 * @param RowsFilterQuery $row_query            Row filter/search compiler.
	 * @param array           $field_schema         Field schema from RowsFilterQuery.
	 * @param string          $where_sql            Compiled filter/search WHERE SQL.
	 * @param string          $join_sql             Compiled filter JOIN SQL.
	 * @param LiveValues|null $live         Calculates formulas for the reader.
	 * @return array
	 */
	private function calculations_for_scope(
		WP_REST_Request $request,
		array $calculation_requests,
		int $collection_id,
		array $row_statuses,
		RowsFilterQuery $row_query,
		array $field_schema,
		string $where_sql,
		string $join_sql,
		?LiveValues $live = null
	): array|WP_Error {
		$posts = $this->query_posts_for_calculations(
			$request,
			$collection_id,
			$row_statuses,
			$row_query,
			$field_schema,
			$where_sql,
			$join_sql
		);
		if ( is_wp_error( $posts ) ) {
			return $posts;
		}

		return $this->calculate_rows( $posts, $calculation_requests, $field_schema, $live );
	}

	/**
	 * Queries every row in the current filter and search scope for calculations.
	 *
	 * @param WP_REST_Request $request       Full request object.
	 * @param int             $collection_id Collection (trait) post ID.
	 * @param string[]        $row_statuses  Post statuses visible to this request.
	 * @param RowsFilterQuery $row_query     Row filter/search compiler.
	 * @param array           $field_schema  Field schema from RowsFilterQuery.
	 * @param string          $where_sql     Compiled filter/search WHERE SQL.
	 * @param string          $join_sql      Compiled filter JOIN SQL.
	 * @return WP_Post[]
	 */
	private function query_posts_for_calculations(
		WP_REST_Request $request,
		int $collection_id,
		array $row_statuses,
		RowsFilterQuery $row_query,
		array $field_schema,
		string $where_sql,
		string $join_sql
	): array|WP_Error {
		global $wpdb;

		$scope = new RowsQueryScope(
			$row_query,
			$field_schema,
			$where_sql,
			$join_sql,
			null,
			'',
			TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id )
		);
		$query = $scope->run(
			$this->build_calculation_query_args( $request, $collection_id, $row_statuses )
		);
		if ( '' !== $wpdb->last_error ) {
			return self::rows_query_failed();
		}

		return array_values(
			array_filter(
				$query->posts,
				static fn( $post ): bool => $post instanceof WP_Post
			)
		);
	}

	/**
	 * Adds the cover, and counts the people properties by display name, for
	 * calculations.
	 *
	 * @param array $field_schema Base query field schema.
	 * @return array
	 */
	private function calculation_field_schema( array $field_schema ): array {
		unset( $field_schema['manual'] );

		$field_schema['cover']       = array(
			'id'     => 0,
			'key'    => 'cover',
			'type'   => 'media',
			'system' => true,
		);
		$field_schema['created_by']  = array(
			'id'     => 0,
			'key'    => 'created_by',
			'type'   => 'text',
			'system' => true,
		);
		$field_schema['modified_by'] = array(
			'id'     => 0,
			'key'    => 'modified_by',
			'type'   => 'text',
			'system' => true,
		);

		return $field_schema;
	}

	/**
	 * Validates the requested `calculations[field-id]=operation` map.
	 *
	 * Drops calculations for unknown fields and calculations the field's
	 * type does not offer.
	 *
	 * @param mixed $raw          Raw request value.
	 * @param array $field_schema Field schema from RowsFilterQuery.
	 * @return array<string,string>|WP_Error
	 */
	private function validated_calculations( mixed $raw, array $field_schema ): array|WP_Error {
		if ( null === $raw || array() === $raw || '' === $raw ) {
			return array();
		}
		if ( ! is_array( $raw ) ) {
			return new WP_Error(
				'cortext_invalid_calculations',
				__( 'Calculations must be an object keyed by field ID.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$schema   = $this->calculation_field_schema( $field_schema );
		$requests = array();
		foreach ( $raw as $field_key => $calculation ) {
			$field_key   = (string) $field_key;
			$calculation = (string) $calculation;

			// A saved view can keep a calculation its column no longer
			// offers. Leave it out rather than fail the whole read.
			if (
				! isset( $schema[ $field_key ] ) ||
				! $this->is_calculation_available( $schema[ $field_key ], $calculation )
			) {
				continue;
			}

			$requests[ $field_key ] = $calculation;
		}

		return $requests;
	}

	/**
	 * Returns all calculations available for a schema field.
	 *
	 * @param array $field Schema field entry.
	 * @return string[]
	 */
	private function calculation_options_for_field( array $field ): array {
		$type          = (string) ( $field['type'] ?? 'text' );
		$count_options = self::PRESENCE_COUNT_CALCULATIONS;
		if ( in_array( $type, self::BOOLEAN_TYPES, true ) ) {
			$count_options = self::BOOLEAN_COUNT_CALCULATIONS;
		} elseif ( in_array( $type, self::SCALAR_COUNT_TYPES, true ) ) {
			$count_options = self::COUNT_CALCULATIONS;
		} elseif ( in_array( $type, self::MULTI_VALUE_TYPES, true ) ) {
			$count_options = self::PRESENCE_COUNT_CALCULATIONS;
		}

		$options = $count_options;
		if ( in_array( 'empty', $count_options, true ) && in_array( 'notEmpty', $count_options, true ) ) {
			$options = array_merge( $options, self::PERCENT_CALCULATIONS );
		}
		if ( in_array( $type, self::NUMBER_TYPES, true ) ) {
			$options = array_merge( $options, self::NUMBER_CALCULATIONS );
		} elseif ( in_array( $type, self::DATE_TYPES, true ) ) {
			$options = array_merge( $options, array( 'min', 'max' ) );
		}

		return array_values( array_unique( $options ) );
	}

	private function is_calculation_available( array $field, string $calculation ): bool {
		return in_array( $calculation, $this->calculation_options_for_field( $field ), true );
	}

	/**
	 * Computes raw calculation values for a list of matching rows.
	 *
	 * @param WP_Post[]            $posts        Matching rows.
	 * @param array<string,string> $requests     Field key => calculation key.
	 * @param array                $field_schema Field schema from RowsFilterQuery.
	 * @param LiveValues|null      $live         Calculates formulas for the reader.
	 * @return array<string,array{calculation:string,value:mixed}>
	 */
	private function calculate_rows( array $posts, array $requests, array $field_schema, ?LiveValues $live = null ): array {
		$schema           = $this->calculation_field_schema( $field_schema );
		$custom_field_ids = array();
		foreach ( $requests as $field_key => $calculation ) {
			if ( 'count' === $calculation ) {
				continue;
			}
			if ( preg_match( '/^field-(\d+)$/', $field_key, $matches ) ) {
				$custom_field_ids[] = (int) $matches[1];
			}
		}
		$custom_field_ids = array_values( array_unique( $custom_field_ids ) );

		$ctx              = new RowFormatContext();
		$ctx->field_types = $this->field_types_map( $custom_field_ids );
		// Calculations only ask whether a row has anyone.
		$ctx->person_avatars = false;
		$ctx->live_formulas  = $live;
		$multi_field_ids     = $this->multi_value_field_ids_from( $ctx->field_types );

		$this->prime_user_cache( $posts, $ctx );
		$related_ids = $this->collect_related_row_ids( $posts, $custom_field_ids, $ctx );
		if ( count( $related_ids ) > 0 ) {
			_prime_post_caches( $related_ids, false, true );
		}

		$results = array();
		foreach ( $requests as $field_key => $calculation ) {
			if ( ! isset( $schema[ $field_key ] ) ) {
				continue;
			}

			if ( 'count' === $calculation ) {
				$results[ $field_key ] = array(
					'calculation' => $calculation,
					'value'       => count( $posts ),
				);
				continue;
			}

			$field  = $schema[ $field_key ];
			$values = array_map(
				function ( WP_Post $post ) use ( $field_key, $field, $ctx, $multi_field_ids ) {
					return $this->calculation_value_for_post( $post, $field_key, $field, $ctx, $multi_field_ids );
				},
				$posts
			);

			$results[ $field_key ] = array(
				'calculation' => $calculation,
				'value'       => $this->calculate_values( $values, $field, $calculation, count( $posts ) ),
			);
		}

		return $results;
	}

	/**
	 * Reads the normalized row value used by table calculations.
	 *
	 * @param WP_Post          $post            Row post.
	 * @param string           $field_key       DataView field key.
	 * @param array            $field           Schema field entry.
	 * @param RowFormatContext $ctx            Formatting context.
	 * @param array<int,true>  $multi_field_ids Multi-value custom fields.
	 * @return mixed
	 */
	private function calculation_value_for_post( WP_Post $post, string $field_key, array $field, RowFormatContext $ctx, array $multi_field_ids ): mixed {
		if ( 'title' === $field_key ) {
			return $post->post_title;
		}
		if ( 'created_at' === $field_key ) {
			return $this->format_gmt_date( $post->post_date_gmt );
		}
		if ( 'modified_at' === $field_key ) {
			return $this->format_gmt_date( $post->post_modified_gmt );
		}
		if ( 'created_by' === $field_key ) {
			return $this->display_name_for( (int) $post->post_author );
		}
		if ( 'modified_by' === $field_key ) {
			return $this->display_name_for( DocumentLastEditor::user_id( $post ) );
		}
		if ( 'cover' === $field_key ) {
			$cover = $this->cover_data_for_post( $post );
			return $cover['url'] ?? '';
		}

		if ( ! preg_match( '/^field-(\d+)$/', $field_key, $matches ) ) {
			return null;
		}

		$field_id   = (int) $matches[1];
		$field_type = (string) ( $field['type'] ?? '' );
		if ( 'relation' === $field_type ) {
			return $this->format_relation_value( $post->ID, $field_id, $ctx );
		}
		if ( 'rollup' === $field_type ) {
			return $this->compute_rollup_value( $post->ID, $field_id, $ctx );
		}
		if ( 'files' === $field_type ) {
			return self::format_files( $this->stored_ids( $post->ID, $field_id ) );
		}
		if ( 'person' === $field_type ) {
			// The people the cell shows, guests included and deleted users
			// left out, like the person field's `getCalculationValue` in JS.
			return $this->format_person_value( $post->ID, $field_id, $ctx );
		}
		if ( null !== $ctx->live_formulas && LiveValues::is_volatile( $field_id ) ) {
			return $this->format_formula_value( $post, $field_id, $ctx );
		}
		return $this->format_typed_value(
			$post->ID,
			$field_id,
			$field_type,
			isset( $multi_field_ids[ $field_id ] )
		);
	}

	/**
	 * Computes one raw calculation value.
	 *
	 * @param array  $values      Normalized row values.
	 * @param array  $field       Schema field entry.
	 * @param string $calculation Calculation key.
	 * @param int    $row_count   Matching row count.
	 * @return mixed
	 */
	private function calculate_values( array $values, array $field, string $calculation, int $row_count ): mixed {
		if ( 'count' === $calculation ) {
			return $row_count;
		}

		$populated = array_values(
			array_filter(
				$values,
				fn( $value ): bool => ! $this->is_empty_calculation_value( $value )
			)
		);

		return match ( $calculation ) {
			'countValues' => count( $populated ),
			'countUnique' => count( array_unique( array_map( array( $this, 'unique_calculation_key' ), $populated ) ) ),
			'empty' => $row_count - count( $populated ),
			'notEmpty' => count( $populated ),
			'percentEmpty' => $row_count > 0 ? ( $row_count - count( $populated ) ) / $row_count : null,
			'percentNotEmpty' => $row_count > 0 ? count( $populated ) / $row_count : null,
			'sum' => $this->sum_calculation_value( $values ),
			'average' => $this->average_calculation_value( $values ),
			'median' => $this->median_calculation_value( $values ),
			'range' => $this->range_calculation_value( $values ),
			'min', 'max' => $this->extrema_calculation_value( $values, $field, $calculation ),
			default => null,
		};
	}

	private function is_empty_calculation_value( mixed $value ): bool {
		return null === $value || '' === $value || ( is_array( $value ) && count( $value ) === 0 );
	}

	private function unique_calculation_key( mixed $value ): string {
		if ( is_array( $value ) ) {
			$items = array_map( 'strval', $value );
			sort( $items, SORT_STRING );
			return (string) wp_json_encode( $items );
		}
		return (string) $value;
	}

	/**
	 * Returns finite numeric values used by math calculations.
	 *
	 * @param array $values Normalized row values.
	 * @return float[]
	 */
	private function numeric_calculation_values( array $values ): array {
		$numbers = array();
		foreach ( $values as $value ) {
			if ( $this->is_empty_calculation_value( $value ) || ! is_numeric( $value ) ) {
				continue;
			}
			$numbers[] = (float) $value;
		}
		return $numbers;
	}

	private function sum_calculation_value( array $values ): ?float {
		$numbers = $this->numeric_calculation_values( $values );
		return count( $numbers ) > 0 ? array_sum( $numbers ) : null;
	}

	private function average_calculation_value( array $values ): ?float {
		$numbers = $this->numeric_calculation_values( $values );
		return count( $numbers ) > 0 ? array_sum( $numbers ) / count( $numbers ) : null;
	}

	private function median_calculation_value( array $values ): ?float {
		$numbers = $this->numeric_calculation_values( $values );
		if ( count( $numbers ) === 0 ) {
			return null;
		}
		sort( $numbers, SORT_NUMERIC );
		$count  = count( $numbers );
		$middle = intdiv( $count, 2 );
		if ( 1 === $count % 2 ) {
			return $numbers[ $middle ];
		}
		return ( $numbers[ $middle - 1 ] + $numbers[ $middle ] ) / 2;
	}

	private function range_calculation_value( array $values ): ?float {
		$numbers = $this->numeric_calculation_values( $values );
		return count( $numbers ) > 0 ? max( $numbers ) - min( $numbers ) : null;
	}

	private function extrema_calculation_value( array $values, array $field, string $direction ): mixed {
		$type = (string) ( $field['type'] ?? 'text' );
		$best = null;
		foreach ( $values as $value ) {
			// The earliest date is a start and the latest is an end, so a
			// range counts at both of its edges.
			if ( in_array( $type, self::DATE_TYPES, true ) ) {
				$value = 'min' === $direction ? DateValue::start( $value, $type ) : DateValue::end( $value, $type );
			}
			$comparable = $this->comparable_calculation_value( $value, $type );
			if ( null === $comparable ) {
				continue;
			}

			if (
				null === $best ||
				( 'min' === $direction && $comparable < $best['comparable'] ) ||
				( 'max' === $direction && $comparable > $best['comparable'] )
			) {
				$best = array(
					'comparable' => $comparable,
					'value'      => $value,
				);
			}
		}

		return $best['value'] ?? null;
	}

	private function comparable_calculation_value( mixed $value, string $type ): int|float|null {
		if ( $this->is_empty_calculation_value( $value ) ) {
			return null;
		}
		if ( in_array( $type, self::NUMBER_TYPES, true ) ) {
			return is_numeric( $value ) ? (float) $value : null;
		}
		if ( in_array( $type, self::DATE_TYPES, true ) ) {
			$timestamp = is_scalar( $value ) ? strtotime( (string) $value ) : false;
			return false === $timestamp ? null : $timestamp;
		}
		return null;
	}

	private function row_statuses_for_request( int $collection_id, WP_REST_Request $request ): array {
		// Rows default to private; public visibility is controlled by the
		// published collection/page gate, not each row's internal status.
		// A draft row is not ready to show, so only the app lists it.
		$statuses = 'edit' === $request['context']
			? array( 'draft', 'private', 'publish' )
			: array( 'private', 'publish' );
		// A collection in Trash took its rows with it. Opening the collection
		// from Trash still shows them, read-only like the rest of it.
		if ( Documents::STATUS_TRASH === get_post_status( $collection_id ) ) {
			$statuses[] = Documents::STATUS_TRASH;
		}
		// An archived collection took its rows with it. Opening the collection
		// from Archived still shows them, read-only like the rest of it.
		if ( Documents::STATUS_ARCHIVED === get_post_status( $collection_id ) ) {
			$statuses[] = Documents::STATUS_ARCHIVED;
		}
		return $statuses;
	}

	/**
	 * Cleans the `include` query param into a list of post IDs.
	 *
	 * Drops non-positive values, removes duplicates, and re-indexes. Empty
	 * input is allowed; the controller handles it before running the query.
	 *
	 * @param mixed $value Raw `include` param.
	 * @return int[]
	 */
	public function sanitize_include_param( mixed $value ): array {
		if ( ! is_array( $value ) ) {
			return array();
		}

		$ids = array();
		foreach ( $value as $item ) {
			$id = absint( $item );
			if ( $id > 0 ) {
				$ids[] = $id;
			}
		}

		return array_values( array_unique( $ids ) );
	}

	/**
	 * Caps `include` at the same per_page ceiling as the rest of the endpoint.
	 *
	 * WP REST runs `validate_callback` before `sanitize_callback`, so the
	 * value here is the raw client input. The cap applies before deduping, so
	 * it can reject a noisy request that would shrink below 100 after sanitize.
	 *
	 * @param mixed $value Raw `include` value from the request.
	 * @return true|WP_Error
	 */
	public function validate_include_param( mixed $value ): bool|WP_Error {
		if ( ! is_array( $value ) ) {
			return new WP_Error(
				'rest_invalid_param',
				/* translators: include is a REST parameter and must remain unchanged. */
				__( 'Pass include as an array of row IDs.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		if ( count( $value ) > 100 ) {
			return new WP_Error(
				'cortext_include_too_many',
				__( 'You can resolve up to 100 rows by ID at a time.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		return true;
	}

	/**
	 * Validates the row page size. ID responses allow larger pages because they
	 * skip row formatting.
	 *
	 * @param mixed           $value   Raw per_page value.
	 * @param WP_REST_Request $request REST request.
	 * @return true|WP_Error
	 */
	public function validate_per_page_param( mixed $value, WP_REST_Request $request ): bool|WP_Error {
		$per_page = (int) $value;
		$max      = 'ids' === (string) $request->get_param( 'shape' ) ? 1000 : 100;
		if ( $per_page >= 1 && $per_page <= $max ) {
			return true;
		}

		return new WP_Error(
			'rest_invalid_param',
			sprintf(
				/* translators: %d: maximum number of rows allowed per page. per_page is a REST parameter and must remain unchanged. */
				__( 'per_page must be between 1 and %d.', 'cortext' ),
				$max
			),
			array( 'status' => 400 )
		);
	}

	/**
	 * Relation, files and person values a document revision stores,
	 * formatted like a row's `cortext_hydrated_meta`. An autosave stores what
	 * it was sent, so links outside the relation's collection are left out,
	 * and so are files the reader can't open unless the document has them.
	 *
	 * @param int $revision_id Revision post ID.
	 * @param int $document_id Document the revision belongs to.
	 * @return array<string,array>
	 */
	private function revision_hydrated_meta( int $revision_id, int $document_id ): array {
		$hydrated = array();
		foreach ( array_keys( Document::trait_field_contexts( $document_id ) ) as $field_id ) {
			$key        = Relations::meta_key( $field_id );
			$field_type = (string) get_post_meta( $field_id, 'type', true );
			if ( 'relation' === $field_type ) {
				$linked           = Relations::rows_in_target_collection(
					Relations::trait_term_id_for_collection( (int) get_post_meta( $field_id, 'related_collection_id', true ) ),
					Relations::relation_values( $revision_id, $field_id )
				);
				$hydrated[ $key ] = array_values(
					array_filter(
						$this->format_relation_value( $revision_id, $field_id ),
						static fn( array $ref ): bool => in_array( $ref['id'], $linked, true )
					)
				);
			} elseif ( 'files' === $field_type ) {
				$current          = $this->stored_ids( $document_id, $field_id );
				$hydrated[ $key ] = array_values(
					array_filter(
						self::format_files( $this->stored_ids( $revision_id, $field_id ) ),
						static fn( array $file ): bool => in_array( $file['id'], $current, true )
							|| Document::is_readable_attachment( $file['id'] )
					)
				);
			} elseif ( 'person' === $field_type ) {
				$hydrated[ $key ] = $this->format_person_value( $revision_id, $field_id );
			}
		}

		return $hydrated;
	}

	/**
	 * Formats resolved references for a relation field. Each reference carries
	 * the target's post status, so clients can mark archived targets, and the
	 * address of its published page, empty while readers can't open it.
	 *
	 * @param int                   $row_id   Row post ID.
	 * @param int                   $field_id Relation field post ID.
	 * @param RowFormatContext|null $ctx      Formatting context for rows responses.
	 * @return array<int,array{id:int,slug:string,title:array{raw:string,rendered:string},collectionId:int,collectionColor:int,status:string,link:string}>
	 */
	private function format_relation_value( int $row_id, int $field_id, ?RowFormatContext $ctx = null ): array {
		$relation_meta = $this->relation_field_meta_for( $field_id, $ctx );
		if ( ! $relation_meta['readable'] ) {
			return array();
		}
		$target_collection_id = $relation_meta['related_collection_id'];
		$target_color         = Document::collection_color( $target_collection_id );

		// Prime raw targets before filtering; the filter calls `get_post`.
		$raw_ids = Relations::relation_values( $row_id, $field_id );
		if ( count( $raw_ids ) > 0 ) {
			_prime_post_caches( $raw_ids, false, true );
			DocumentIdentity::prime_icon_images( $raw_ids );
		}

		$refs = array();
		foreach ( $this->visible_relation_values_from_ids( $raw_ids, $ctx ) as $target_id ) {
			$target = get_post( $target_id );
			if ( ! $target instanceof WP_Post ) {
				continue;
			}
			$link = $this->public_link( $target );
			$ref  = array(
				'id'              => $target_id,
				'slug'            => (string) $target->post_name,
				'title'           => array(
					'raw'      => $target->post_title,
					'rendered' => $target->post_title,
				),
				'collectionId'    => $target_collection_id,
				'collectionColor' => $target_color,
				'status'          => $target->post_status,
				'link'            => $link,
			);
			// A public read carries icons only for documents readers can open.
			$shows_icon = '' !== $link || ! ( $ctx->public_view ?? false );
			$icon       = $shows_icon ? (string) get_post_meta( $target_id, DocumentIdentity::META_KEY, true ) : '';
			if ( '' !== $icon ) {
				$ref['icon'] = $icon;
			}
			$refs[] = $ref + self::icon_address( $icon );
		}

		return $refs;
	}

	/**
	 * Reads relation field config through the current formatting context.
	 *
	 * @param int                   $field_id Relation field post ID.
	 * @param RowFormatContext|null $ctx Optional formatting context.
	 * @return array{related_collection_id: int, readable: bool}
	 */
	private function relation_field_meta_for( int $field_id, ?RowFormatContext $ctx ): array {
		if ( null !== $ctx && isset( $ctx->relation_field_meta[ $field_id ] ) ) {
			return $ctx->relation_field_meta[ $field_id ];
		}
		$target_collection_id = (int) get_post_meta( $field_id, 'related_collection_id', true );
		$entry                = array(
			'related_collection_id' => $target_collection_id,
			// Chips and rollups show the target collection's rows, so they
			// follow the same read rule as listing that collection.
			'readable'              => Relations::can_read_collection( $target_collection_id ),
		);
		if ( null !== $ctx ) {
			$ctx->relation_field_meta[ $field_id ] = $entry;
		}
		return $entry;
	}

	/**
	 * Reads rollup field config through the current formatting context.
	 *
	 * @param int                   $field_id Rollup field post ID.
	 * @param RowFormatContext|null $ctx Optional formatting context.
	 * @return array{relation_field_id: int, target_field_id: int, aggregator: string, invalid: bool} The
	 *         target is `TITLE_TARGET_ID` for a rollup of the related documents' titles.
	 */
	private function rollup_field_meta_for( int $field_id, ?RowFormatContext $ctx ): array {
		if ( null !== $ctx && isset( $ctx->rollup_field_meta[ $field_id ] ) ) {
			return $ctx->rollup_field_meta[ $field_id ];
		}
		$aggregator = (string) get_post_meta( $field_id, 'rollup_aggregator', true );
		$target     = Field::rollup_target( $field_id );
		$entry      = array(
			'relation_field_id' => (int) get_post_meta( $field_id, 'rollup_relation_field_id', true ),
			'target_field_id'   => Field::ROLLUP_TITLE_TARGET === $target ? self::TITLE_TARGET_ID : $target,
			'aggregator'        => '' === $aggregator ? 'count' : $aggregator,
			'invalid'           => '' !== (string) get_post_meta( $field_id, 'rollup_invalid', true ),
		);
		if ( null !== $ctx ) {
			$ctx->rollup_field_meta[ $field_id ] = $entry;
		}
		return $entry;
	}

	/**
	 * Reads the field type for a rollup target field. Target fields share the
	 * `field_types` cache with the rendering collection's fields; both are
	 * just `field_id => type` and never disagree on the same ID.
	 *
	 * @param int                   $field_id Target field post ID.
	 * @param RowFormatContext|null $ctx      Optional formatting context.
	 */
	private function target_field_type_for( int $field_id, ?RowFormatContext $ctx ): string {
		if ( null !== $ctx && isset( $ctx->field_types[ $field_id ] ) ) {
			return $ctx->field_types[ $field_id ];
		}
		$type = (string) get_post_meta( $field_id, 'type', true );
		if ( null !== $ctx ) {
			$ctx->field_types[ $field_id ] = $type;
		}
		return $type;
	}

	/**
	 * Returns relation targets that should show up now. Trashed targets stay in
	 * meta so restore can bring the relation back, but chips and rollups ignore
	 * them while they are in Trash.
	 *
	 * @param int $row_id   Row post ID.
	 * @param int $field_id Relation field post ID.
	 * @return int[]
	 */
	private function visible_relation_values( int $row_id, int $field_id ): array {
		return $this->visible_relation_values_from_ids(
			Relations::relation_values( $row_id, $field_id )
		);
	}

	/**
	 * Filters trashed targets out of raw relation IDs, and in a public read the
	 * rows visitors don't see too. Callers can prime the post cache first,
	 * before this method starts calling `get_post`.
	 *
	 * @param int[]                 $raw_ids Raw target IDs from `Relations::relation_values`.
	 * @param RowFormatContext|null $ctx Optional formatting context.
	 * @return int[]
	 */
	private function visible_relation_values_from_ids( array $raw_ids, ?RowFormatContext $ctx = null ): array {
		$hidden = Relations::hidden_target_statuses( $ctx->public_view ?? false );
		$ids    = array();
		foreach ( $raw_ids as $target_id ) {
			$target = get_post( $target_id );
			if ( $target instanceof WP_Post && ! in_array( $target->post_status, $hidden, true ) ) {
				$ids[] = $target_id;
			}
		}
		return $ids;
	}

	/**
	 * A row's value for a rollup, as the row shows it to the current user.
	 *
	 * @param int             $row_id   Row post ID.
	 * @param int             $field_id Rollup field post ID.
	 * @param LiveValues|null $live     Calculates the formulas it reads,
	 *                                  instead of reading their stored values.
	 */
	public function rollup_value( int $row_id, int $field_id, ?LiveValues $live = null ): mixed {
		$ctx = null;
		if ( null !== $live ) {
			$ctx                = new RowFormatContext();
			$ctx->public_view   = $live->public_view;
			$ctx->live_formulas = $live;
		}
		return $this->compute_rollup_value( $row_id, $field_id, $ctx );
	}

	private function compute_rollup_value( int $row_id, int $field_id, ?RowFormatContext $ctx = null ): mixed {
		$rollup_meta = $this->rollup_field_meta_for( $field_id, $ctx );
		// The target changed shape under this rollup, so the stored aggregator
		// no longer describes something computable. Render empty and let the
		// field editor offer a repair rather than aggregate the wrong thing.
		if ( $rollup_meta['invalid'] ) {
			return null;
		}

		$relation_field_id = $rollup_meta['relation_field_id'];
		$target_field_id   = $rollup_meta['target_field_id'];
		$aggregator        = $rollup_meta['aggregator'];

		// Prime raw targets before filtering or reading rollup values.
		$raw_ids = $this->relation_field_meta_for( $relation_field_id, $ctx )['readable']
			? Relations::relation_values( $row_id, $relation_field_id )
			: array();
		if ( count( $raw_ids ) > 0 ) {
			_prime_post_caches( $raw_ids, false, true );
		}

		$related_ids = $this->visible_relation_values_from_ids( $raw_ids, $ctx );
		if ( 'count' === $aggregator ) {
			return count( $related_ids );
		}
		if ( ( $target_field_id < 1 && self::TITLE_TARGET_ID !== $target_field_id ) || count( $related_ids ) === 0 ) {
			return 'sum' === $aggregator ? 0 : null;
		}

		if ( in_array( $aggregator, array( 'show_original', 'show_unique' ), true ) ) {
			$values = $this->rollup_values( $related_ids, $target_field_id, $ctx );
			return 'show_unique' === $aggregator ? $this->unique_rollup_values( $values ) : $values;
		}

		if ( in_array( $aggregator, array( 'count_values', 'count_unique', 'empty', 'not_empty', 'percent_empty', 'percent_not_empty' ), true ) ) {
			return $this->count_rollup_value( $related_ids, $target_field_id, $aggregator, $ctx );
		}

		if ( in_array( $aggregator, array( 'checked', 'unchecked', 'percent_checked', 'percent_unchecked' ), true ) ) {
			return $this->checkbox_rollup_value( $related_ids, $target_field_id, $aggregator, $ctx );
		}

		if ( in_array( $aggregator, array( 'earliest', 'latest' ), true ) ) {
			return $this->date_extrema_rollup_value( $related_ids, $target_field_id, 'earliest' === $aggregator ? 'min' : 'max', $ctx );
		}

		if ( 'date_range' === $aggregator ) {
			$start = $this->date_extrema_rollup_value( $related_ids, $target_field_id, 'min', $ctx );
			$end   = $this->date_extrema_rollup_value( $related_ids, $target_field_id, 'max', $ctx );
			if ( null === $start && null === $end ) {
				return null;
			}
			return array(
				'start' => $start,
				'end'   => $end,
			);
		}

		$numbers = $this->numeric_rollup_values( $related_ids, $target_field_id, $ctx );
		if ( count( $numbers ) === 0 ) {
			return 'sum' === $aggregator ? 0 : null;
		}

		return match ( $aggregator ) {
			'sum' => array_sum( $numbers ),
			'avg' => array_sum( $numbers ) / count( $numbers ),
			'median' => $this->median_rollup_value( $numbers ),
			'min' => min( $numbers ),
			'max' => max( $numbers ),
			'range' => max( $numbers ) - min( $numbers ),
			default => null,
		};
	}

	/**
	 * Returns flattened, non-empty values from related rows for a target field.
	 *
	 * @param int[]                 $row_ids         Related row IDs.
	 * @param int                   $target_field_id Rollup target field post ID.
	 * @param RowFormatContext|null $ctx Optional formatting context.
	 * @return array<int,mixed>
	 */
	private function rollup_values( array $row_ids, int $target_field_id, ?RowFormatContext $ctx = null ): array {
		$values = array();
		foreach ( $row_ids as $row_id ) {
			foreach ( $this->rollup_values_for_row( $row_id, $target_field_id, $ctx ) as $value ) {
				$values[] = $value;
			}
		}
		return $values;
	}

	/**
	 * Returns flattened values for one related row.
	 *
	 * @param int                   $row_id          Related row ID.
	 * @param int                   $target_field_id Rollup target field post ID.
	 * @param RowFormatContext|null $ctx Optional formatting context.
	 * @return array<int,mixed>
	 */
	private function rollup_values_for_row( int $row_id, int $target_field_id, ?RowFormatContext $ctx = null ): array {
		if ( self::TITLE_TARGET_ID === $target_field_id ) {
			// Read as the relation's chips read it.
			$title = (string) get_post( $row_id )?->post_title;
			return '' === $title ? array() : array( $title );
		}
		$type = $this->target_field_type_for( $target_field_id, $ctx );
		if ( 'relation' === $type ) {
			return $this->format_relation_value( $row_id, $target_field_id, $ctx );
		}

		$key = Relations::meta_key( $target_field_id );
		if ( 'multiselect' === $type ) {
			return array_values(
				array_filter(
					get_post_meta( $row_id, $key, false ),
					static fn( $value ) => '' !== $value && null !== $value
				)
			);
		}

		$value = $this->rollup_target_value( $row_id, $target_field_id, $ctx );
		return '' === $value || null === $value ? array() : array( $value );
	}

	/**
	 * A related row's value for the property a rollup reads, as stored or, for
	 * formulas calculated for the reader, as it would be.
	 *
	 * @param int                   $row_id   Related row post ID.
	 * @param int                   $field_id Target field post ID.
	 * @param RowFormatContext|null $ctx      Formatting context.
	 */
	private function rollup_target_value( int $row_id, int $field_id, ?RowFormatContext $ctx ): mixed {
		$row = null !== $ctx?->live_formulas && LiveValues::is_volatile( $field_id ) ? get_post( $row_id ) : null;
		return $row instanceof WP_Post
			? (string) $ctx->live_formulas->value( $row, $field_id )
			: get_post_meta( $row_id, Relations::meta_key( $field_id ), true );
	}

	/**
	 * Returns unique values while preserving relation order.
	 *
	 * @param array<int,mixed> $values Values to de-duplicate.
	 * @return array<int,mixed>
	 */
	private function unique_rollup_values( array $values ): array {
		$seen   = array();
		$unique = array();
		foreach ( $values as $value ) {
			$key = wp_json_encode( $value );
			if ( isset( $seen[ $key ] ) ) {
				continue;
			}
			$seen[ $key ] = true;
			$unique[]     = $value;
		}
		return $unique;
	}

	/**
	 * Computes count and percent rollups.
	 *
	 * @param int[]                 $row_ids         Related row IDs.
	 * @param int                   $target_field_id Rollup target field post ID.
	 * @param string                $aggregator      Rollup aggregator.
	 * @param RowFormatContext|null $ctx             Optional formatting context.
	 */
	private function count_rollup_value( array $row_ids, int $target_field_id, string $aggregator, ?RowFormatContext $ctx = null ): int|float {
		$total = count( $row_ids );
		if ( 'count_values' === $aggregator ) {
			return count( $this->rollup_values( $row_ids, $target_field_id, $ctx ) );
		}
		if ( 'count_unique' === $aggregator ) {
			return count( $this->unique_rollup_values( $this->rollup_values( $row_ids, $target_field_id, $ctx ) ) );
		}

		$not_empty = 0;
		foreach ( $row_ids as $row_id ) {
			if ( count( $this->rollup_values_for_row( $row_id, $target_field_id, $ctx ) ) > 0 ) {
				++$not_empty;
			}
		}
		$empty = $total - $not_empty;

		return match ( $aggregator ) {
			'empty' => $empty,
			'not_empty' => $not_empty,
			'percent_empty' => $total > 0 ? $empty / $total : 0,
			'percent_not_empty' => $total > 0 ? $not_empty / $total : 0,
			default => 0,
		};
	}

	/**
	 * Counts the related rows whose checkbox is checked or unchecked, or
	 * their share as a fraction. A box never set counts as unchecked.
	 *
	 * @param int[]                 $row_ids         Related row IDs.
	 * @param int                   $target_field_id Checkbox field post ID.
	 * @param string                $aggregator      `checked`, `unchecked`, `percent_checked` or `percent_unchecked`.
	 * @param RowFormatContext|null $ctx Optional formatting context.
	 */
	private function checkbox_rollup_value( array $row_ids, int $target_field_id, string $aggregator, ?RowFormatContext $ctx = null ): int|float {
		$total   = count( $row_ids );
		$checked = count(
			array_filter(
				$row_ids,
				fn( int $row_id ): bool => Relations::is_truthy( $this->rollup_target_value( $row_id, $target_field_id, $ctx ) )
			)
		);

		return match ( $aggregator ) {
			'checked' => $checked,
			'unchecked' => $total - $checked,
			'percent_checked' => $checked / $total,
			default => ( $total - $checked ) / $total,
		};
	}

	/**
	 * Returns numeric values for a rollup target field.
	 *
	 * @param int[]                 $row_ids Related row IDs.
	 * @param int                   $target_field_id Rollup target field post ID.
	 * @param RowFormatContext|null $ctx Optional formatting context.
	 * @return float[]
	 */
	private function numeric_rollup_values( array $row_ids, int $target_field_id, ?RowFormatContext $ctx = null ): array {
		$values = array();
		foreach ( $row_ids as $row_id ) {
			$value = $this->rollup_target_value( $row_id, $target_field_id, $ctx );
			if ( '' !== $value && null !== $value && is_numeric( $value ) ) {
				$values[] = (float) $value;
			}
		}
		return $values;
	}

	/**
	 * Returns the median numeric value for a rollup target field.
	 *
	 * @param float[] $numbers Numeric values.
	 */
	private function median_rollup_value( array $numbers ): float {
		sort( $numbers, SORT_NUMERIC );
		$count  = count( $numbers );
		$middle = intdiv( $count, 2 );
		if ( 1 === $count % 2 ) {
			return $numbers[ $middle ];
		}
		return ( $numbers[ $middle - 1 ] + $numbers[ $middle ] ) / 2;
	}

	/**
	 * Returns the earliest or latest date-like value for a rollup target field.
	 *
	 * @param int[]                 $row_ids         Related row IDs.
	 * @param int                   $target_field_id Rollup target field post ID.
	 * @param string                $direction       Either `min` or `max`.
	 * @param RowFormatContext|null $ctx Optional formatting context.
	 */
	private function date_extrema_rollup_value( array $row_ids, int $target_field_id, string $direction, ?RowFormatContext $ctx = null ): ?string {
		$type      = FieldTypeRegistry::effective_type_for_field( $target_field_id );
		$best_time = null;
		$best      = null;
		foreach ( $row_ids as $row_id ) {
			// Earliest looks at starts and latest at ends, so a range target
			// widens the result on both sides.
			$stored = $this->rollup_target_value( $row_id, $target_field_id, $ctx );
			$value  = 'min' === $direction ? DateValue::start( $stored, $type ) : DateValue::end( $stored, $type );
			if ( '' === $value ) {
				continue;
			}
			$time = strtotime( $value );
			if ( false === $time ) {
				continue;
			}
			if ( null === $best_time || ( 'min' === $direction ? $time < $best_time : $time > $best_time ) ) {
				$best_time = $time;
				$best      = $value;
			}
		}
		return $best;
	}

	/**
	 * Returns a map of field ID to field type, reading post meta once per field.
	 *
	 * @param int[] $field_ids Field post IDs.
	 * @return array<int, string>
	 */
	private function field_types_map( array $field_ids ): array {
		$types = array();
		foreach ( $field_ids as $field_id ) {
			$types[ $field_id ] = (string) get_post_meta( $field_id, 'type', true );
		}
		return $types;
	}

	/**
	 * Returns the subset of field IDs whose type stores multiple values.
	 *
	 * @param int[] $field_ids All field IDs for the collection.
	 * @return array<int, true> Keyed by field ID for fast lookup.
	 */
	private function multi_value_field_ids( array $field_ids ): array {
		return $this->multi_value_field_ids_from( $this->field_types_map( $field_ids ) );
	}

	/**
	 * Builds the multi-value map from field types that were already loaded.
	 *
	 * @param array<int, string> $field_types Field ID => type.
	 * @return array<int, true>
	 */
	private function multi_value_field_ids_from( array $field_types ): array {
		$multi = array();
		foreach ( $field_types as $field_id => $field_type ) {
			if ( in_array( $field_type, array( 'multiselect', 'files', 'person' ), true )
				|| ( 'relation' === $field_type && Relations::relation_is_multiple( $field_id ) ) ) {
				$multi[ $field_id ] = true;
			}
		}
		return $multi;
	}

	/**
	 * Collects raw related row and attachment IDs for the current page.
	 *
	 * @param WP_Post[]        $posts      Posts in the current page.
	 * @param int[]            $field_ids  Collection field IDs.
	 * @param RowFormatContext $ctx        Formatting context to reuse later.
	 * @return int[] Deduplicated list of related row and attachment IDs.
	 */
	private function collect_related_row_ids( array $posts, array $field_ids, RowFormatContext $ctx ): array {
		if ( count( $posts ) === 0 ) {
			return array();
		}

		$relation_field_ids = array();
		$files_field_ids    = array();
		foreach ( $field_ids as $field_id ) {
			$type = $ctx->field_types[ $field_id ] ?? '';
			if ( 'files' === $type ) {
				$files_field_ids[] = $field_id;
				continue;
			}
			if ( 'relation' === $type ) {
				$relation_field_ids[ $field_id ] = true;
				// The formatter needs this config later, so load it now.
				$this->relation_field_meta_for( $field_id, $ctx );
				continue;
			}
			if ( 'rollup' === $type ) {
				$rollup_meta = $this->rollup_field_meta_for( $field_id, $ctx );
				if ( $rollup_meta['relation_field_id'] > 0 ) {
					$relation_field_ids[ $rollup_meta['relation_field_id'] ] = true;
				}
			}
		}

		if ( count( $relation_field_ids ) === 0 && count( $files_field_ids ) === 0 ) {
			return array();
		}

		$ids = array();
		foreach ( $posts as $post ) {
			foreach ( array_keys( $relation_field_ids ) as $relation_field_id ) {
				foreach ( Relations::relation_values( $post->ID, $relation_field_id ) as $target_id ) {
					$ids[ $target_id ] = true;
				}
			}
			foreach ( $files_field_ids as $files_field_id ) {
				foreach ( $this->stored_ids( $post->ID, $files_field_id ) as $attachment_id ) {
					$ids[ $attachment_id ] = true;
				}
			}
		}
		return array_keys( $ids );
	}

	/**
	 * Adds hydrated relation values and rollups to the normal row REST
	 * response. Row detail views fetch with `useEntityRecord`, so this
	 * keeps them aligned with `/cortext/v1/rows`. Whoever can't edit the
	 * document gets only what its public page shows.
	 *
	 * @param WP_REST_Response $response The prepared response object.
	 * @param WP_Post          $post     The post being prepared.
	 * @param WP_REST_Request  $request  REST request used to prepare the post.
	 * @return WP_REST_Response
	 */
	public function filter_rest_prepare_row( $response, WP_Post $post, ?WP_REST_Request $request = null ): WP_REST_Response {
		if ( ! $response instanceof WP_REST_Response ) {
			return $response;
		}

		if ( Document::POST_TYPE !== $post->post_type ) {
			return $response;
		}

		$context    = $request instanceof WP_REST_Request ? (string) $request->get_param( 'context' ) : 'edit';
		$shown_only = Document::sends_only_shown_properties( $post, $context );
		// The public page keeps a password-protected row's properties behind
		// the password, with the rest of its content.
		if ( $shown_only && '' !== $post->post_password ) {
			return $response;
		}
		return $this->add_row_values( $response, $post, $request, $shown_only );
	}

	/**
	 * Adds a row's system fields, cover and hydrated values to a response.
	 *
	 * @param WP_REST_Response     $response   Response to add to.
	 * @param WP_Post              $post       Row post.
	 * @param WP_REST_Request|null $request    REST request, for its context and `_fields`.
	 * @param bool                 $shown_only Whether to leave out who created
	 *                                         and edited the row, and the
	 *                                         properties its public page hides.
	 */
	private function add_row_values( WP_REST_Response $response, WP_Post $post, ?WP_REST_Request $request, bool $shown_only ): WP_REST_Response {
		$requested_fields    = $this->requested_rest_row_fields( $request );
		$include             = static fn( string $field ): bool => null === $requested_fields
			|| rest_is_field_included( $field, $requested_fields );
		$include_created_at  = $include( 'created_at' );
		$include_modified_at = $include( 'modified_at' );
		$include_created_by  = ! $shown_only && ( $include( 'created_by' ) || $include( 'created_by_id' ) );
		$include_modified_by = ! $shown_only && ( $include( 'modified_by' ) || $include( 'modified_by_id' ) );
		$include_cover       = $include( 'cover' );
		$include_hydrated    = $include( 'cortext_hydrated_meta' );

		if ( ! $include_created_at && ! $include_modified_at && ! $include_created_by
			&& ! $include_modified_by && ! $include_cover && ! $include_hydrated ) {
			return $response;
		}

		$context          = $request instanceof WP_REST_Request ? (string) $request->get_param( 'context' ) : 'edit';
		$shows_own_values = Document::shows_own_values( $post, $context );
		$collections      = array_values(
			array_filter(
				( new Documents() )->find_visible_traits_for_document( $post ),
				static fn( WP_Post $collection ): bool => $shows_own_values
					|| Document::can_access_collection_fields( $collection, $context )
			)
		);
		$is_row           = count( $collections ) > 0;
		// Every document shows who created and last edited it to the people who
		// can edit it. Pages and collections have no fields to gate that on, so
		// they only get the values in the `edit` context.
		if ( ! $is_row && 'edit' !== $context ) {
			return $response;
		}

		$data = $response->get_data();

		// Match `format_row` for system fields too. The normal WP response
		// exposes `date_gmt` but no author, and the row field getters read
		// neither.
		if ( $include_created_at ) {
			$data['created_at'] = $this->format_gmt_date( $post->post_date_gmt );
		}
		if ( $include_modified_at ) {
			$data['modified_at'] = $this->format_gmt_date( $post->post_modified_gmt );
		}
		if ( $include_created_by ) {
			$data['created_by_id'] = (int) $post->post_author;
			$data['created_by']    = $this->display_name_for( $data['created_by_id'] );
		}
		if ( $include_modified_by ) {
			$data['modified_by_id'] = DocumentLastEditor::user_id( $post );
			$data['modified_by']    = $this->display_name_for( $data['modified_by_id'] );
		}
		if ( ! $is_row ) {
			$response->set_data( $data );
			return $response;
		}
		if ( $include_cover ) {
			$data['cover'] = $this->cover_data_for_post( $post );
		}

		// Hydrate relation and rollup values for every collection the row belongs
		// to, de-duplicated, so a multi-collection row's detail shows values for
		// all of its groups instead of only the source collection.
		$field_ids = array();
		if ( $include_hydrated ) {
			foreach ( $collections as $collection ) {
				$collection_field_ids = $shown_only
					? Document::detail_layout_visible_field_ids( $collection->ID )
					: Document::collection_field_ids( $collection->ID );
				foreach ( $collection_field_ids as $field_id ) {
					$field_ids[ (int) $field_id ] = (int) $field_id;
				}
			}
			$field_ids = array_values( $field_ids );
		}
		if ( count( $field_ids ) > 0 ) {
			// Keep hydrated values out of `meta`. Those keys are registered as
			// strings; if autosave sends hydrated objects back, REST rejects the
			// save with 400. `cortext_hydrated_meta` is read-only display data.
			$ctx = $this->row_format_context_for_collection( $request, (int) $collections[0]->ID, $field_ids );
			// Editor reads refresh the stored formula values first; reads that
			// calculate them for the reader don't write.
			if ( 'edit' === $context && null === $ctx->live_formulas ) {
				foreach ( $collections as $collection ) {
					FormulaMaterializer::recompute_row( (int) $collection->ID, $post->ID );
				}
			}
			$related_row_ids = $this->collect_related_row_ids( array( $post ), $field_ids, $ctx );
			if ( count( $related_row_ids ) > 0 ) {
				_prime_post_caches( $related_row_ids, false, true );
			}

			$hydrated        = array();
			$multi_field_ids = $this->multi_value_field_ids_from( $ctx->field_types );
			foreach ( $field_ids as $field_id ) {
				$field_type = $ctx->field_types[ $field_id ] ?? (string) get_post_meta( $field_id, 'type', true );
				$key        = "field-{$field_id}";

				if ( 'relation' === $field_type ) {
					$hydrated[ $key ] = $this->format_relation_value( $post->ID, $field_id, $ctx );
				} elseif ( 'rollup' === $field_type ) {
					$hydrated[ $key ] = $this->compute_rollup_value( $post->ID, $field_id, $ctx );
				} elseif ( 'files' === $field_type ) {
					$hydrated[ $key ] = self::format_files( $this->stored_ids( $post->ID, $field_id ) );
				} elseif ( 'person' === $field_type ) {
					$hydrated[ $key ] = $this->format_person_value( $post->ID, $field_id, $ctx );
				} elseif ( 'formula' === $field_type ) {
					$hydrated[ $key ] = $this->format_formula_value( $post, $field_id, $ctx );
				} else {
					$hydrated[ $key ] = $this->format_typed_value(
						$post->ID,
						$field_id,
						$field_type,
						isset( $multi_field_ids[ $field_id ] )
					);
				}
				if ( UrlTitle::TYPE === $field_type ) {
					$hydrated += self::url_title_meta( $post->ID, $field_id );
				}
			}

			$data['cortext_hydrated_meta'] = $hydrated;
		}

		$response->set_data( $data );
		return $response;
	}

	/**
	 * Returns a row's typed values: one entry per field of every collection
	 * the row shows, keyed by field id, plus the system fields. They are the
	 * values the row REST response carries, read the same way, for server-side
	 * callers such as property bindings. In the `view` context, people who
	 * can't edit the row get only the fields its page shows, and none until
	 * they enter its password.
	 *
	 * @param WP_Post $post    Row post.
	 * @param string  $context `view` for public output, `edit` for editors.
	 * @return array{fields:array<int,mixed>,url_titles:array<int,array{title:string,icon:string}>,system:array<string,string>}|null
	 *         Null when the post is not a row the viewer can read fields of.
	 */
	public function typed_values_for_row( WP_Post $post, string $context = 'view' ): ?array {
		$shown_only = Document::sends_only_shown_properties( $post, $context );
		if ( $shown_only && post_password_required( $post ) ) {
			return null;
		}

		$request = new WP_REST_Request( 'GET' );
		$request->set_param( 'context', $context );
		$data = $this->add_row_values( new WP_REST_Response( array() ), $post, $request, $shown_only )->get_data();
		if ( ! isset( $data['created_at'] ) || ! array_key_exists( 'cover', $data ) ) {
			return null;
		}

		$hydrated   = $data['cortext_hydrated_meta'] ?? array();
		$fields     = array();
		$url_titles = array();
		foreach ( $hydrated as $key => $value ) {
			if ( ! str_starts_with( (string) $key, 'field-' ) ) {
				continue;
			}
			$field_id            = (int) substr( (string) $key, strlen( 'field-' ) );
			$fields[ $field_id ] = $value;
			$url_title           = $hydrated[ UrlTitle::key( $field_id ) ] ?? null;
			if ( null !== $url_title ) {
				$url_titles[ $field_id ] = $url_title;
			}
		}

		return array(
			'fields'     => $fields,
			'url_titles' => $url_titles,
			'system'     => array(
				'created_at'  => (string) $data['created_at'],
				'modified_at' => (string) $data['modified_at'],
				'created_by'  => $this->display_name_for( (int) $post->post_author ),
				'modified_by' => $this->display_name_for( DocumentLastEditor::user_id( $post ) ),
			),
		);
	}

	/**
	 * Reads the core REST field projection to decide which row fields to add.
	 *
	 * WordPress treats a missing or empty `_fields` value as a full response.
	 *
	 * @param WP_REST_Request|null $request REST request used to prepare the post.
	 * @return string[]|null Requested fields, or null for a full response.
	 */
	private function requested_rest_row_fields( ?WP_REST_Request $request ): ?array {
		if ( null === $request || ! isset( $request['_fields'] ) ) {
			return null;
		}

		$fields = array_map( 'trim', wp_parse_list( $request['_fields'] ) );
		return count( $fields ) > 0 ? $fields : null;
	}

	/**
	 * Formats a single row post for the response.
	 *
	 * @param WP_Post                 $post            Entry post object.
	 * @param int[]                   $field_ids       Valid field IDs for the collection.
	 * @param array<int,true>         $multi_field_ids Field IDs that are multi-value.
	 * @param RowFormatContext|null   $ctx             Formatting context for rows responses.
	 * @param array<string,true>|null $public_keys     Keys a public read shows, or null for the editor.
	 * @return array
	 */
	private function format_row( WP_Post $post, array $field_ids, array $multi_field_ids, ?RowFormatContext $ctx = null, ?array $public_keys = null ): array {
		$meta = array();
		foreach ( $field_ids as $field_id ) {
			$key        = "field-{$field_id}";
			$field_type = $ctx->field_types[ $field_id ] ?? (string) get_post_meta( $field_id, 'type', true );

			if ( 'relation' === $field_type ) {
				$meta[ $key ] = $this->format_relation_value( $post->ID, $field_id, $ctx );
			} elseif ( 'rollup' === $field_type ) {
				$meta[ $key ] = $this->compute_rollup_value( $post->ID, $field_id, $ctx );
			} elseif ( 'files' === $field_type ) {
				$meta[ $key ] = self::format_files( $this->stored_ids( $post->ID, $field_id ) );
			} elseif ( 'person' === $field_type ) {
				$meta[ $key ] = $this->format_person_value( $post->ID, $field_id, $ctx );
			} elseif ( 'formula' === $field_type ) {
				$meta[ $key ] = $this->format_formula_value( $post, $field_id, $ctx );
			} else {
				$meta[ $key ] = $this->format_typed_value(
					$post->ID,
					$field_id,
					$field_type,
					isset( $multi_field_ids[ $field_id ] )
				);
			}

			if ( PlaceValue::TYPE === $field_type ) {
				foreach ( PlaceValue::detail_keys( $field_id ) as $detail_key ) {
					$meta[ $detail_key ] = (string) get_post_meta( $post->ID, $detail_key, true );
				}
			} elseif ( UrlTitle::TYPE === $field_type ) {
				$meta += self::url_title_meta( $post->ID, $field_id );
			}
		}

		$icon = (string) get_post_meta( $post->ID, DocumentIdentity::META_KEY, true );
		// Include the document icon so the row renders with its glyph in
		// the table (and anywhere else the title gets a leading icon).
		$meta[ DocumentIdentity::META_KEY ] = $icon;

		$created_by_id  = (int) $post->post_author;
		$modified_by_id = DocumentLastEditor::user_id( $post );
		$cover_id       = (int) get_post_thumbnail_id( $post );

		$row = array(
			'id'               => $post->ID,
			'title'            => array(
				'raw'      => $post->post_title,
				'rendered' => $post->post_title,
			),
			'status'           => $post->post_status,
			'link'             => $this->public_link( $post ),
			'parent'           => $ctx->parent_ids[ (int) $post->ID ] ?? 0,
			'child_count'      => $ctx->child_counts[ (int) $post->ID ] ?? 0,
			'cortext_frozen'   => DocumentFreeze::details( (int) $post->ID ),
			// Someone else's row in a collection the user can read stays
			// read-only for them.
			'cortext_can_edit' => current_user_can( 'edit_post', $post->ID ),
			'created_at'       => $this->format_gmt_date( $post->post_date_gmt ),
			'modified_at'      => $this->format_gmt_date( $post->post_modified_gmt ),
			'created_by'       => $this->display_name_for( $created_by_id ),
			'created_by_id'    => $created_by_id,
			'modified_by'      => $this->display_name_for( $modified_by_id ),
			'modified_by_id'   => $modified_by_id,
			'featured_media'   => $cover_id,
			'cover'            => $this->cover_data_for_post( $post ),
			'meta'             => $meta,
		) + self::icon_address( $icon );
		if ( null === $public_keys ) {
			return $row;
		}

		// A public read leaves out the status, the lock, edit access and user
		// IDs, and every built-in column its view doesn't show.
		$hidden = array(
			'status'           => true,
			'cortext_frozen'   => true,
			'cortext_can_edit' => true,
			'created_by_id'    => true,
			'modified_by_id'   => true,
		);
		foreach ( array( 'created_at', 'modified_at', 'created_by', 'modified_by' ) as $key ) {
			if ( ! isset( $public_keys[ $key ] ) ) {
				$hidden[ $key ] = true;
			}
		}
		if ( ! isset( $public_keys[ PublicViewFields::SUB_ITEMS ] ) ) {
			$hidden['parent']      = true;
			$hidden['child_count'] = true;
		}
		if ( ! isset( $public_keys['cover'] ) ) {
			$hidden['cover']          = true;
			$hidden['featured_media'] = true;
		}
		return array_diff_key( $row, $hidden );
	}

	/**
	 * The title of the page a URL property links to and its site's icon, or
	 * nothing without a title. Goes only beside a value the response already
	 * carries. The address lets the client tell when the value it holds has
	 * moved on.
	 *
	 * @param int $row_id   Row post ID.
	 * @param int $field_id URL field post ID.
	 * @return array<string,array{url:string,title:string,icon:string}>
	 */
	private static function url_title_meta( int $row_id, int $field_id ): array {
		$title = UrlTitle::for_row( $row_id, $field_id );
		return null === $title ? array() : array( UrlTitle::key( $field_id ) => $title );
	}

	/**
	 * The address of an uploaded icon, which published pages can't look up,
	 * or nothing for the other kinds.
	 *
	 * @param string $icon Stored icon, as JSON.
	 * @return array{icon_url?:string}
	 */
	private static function icon_address( string $icon ): array {
		$url = DocumentIdentity::icon_image_url( $icon );
		return '' === $url ? array() : array( 'icon_url' => $url );
	}

	/**
	 * The address of a row's published page, or an empty string while
	 * readers can't open it, so public views link only rows that have one.
	 *
	 * @param WP_Post $post Row post object.
	 */
	private function public_link( WP_Post $post ): string {
		return PublishedOnPages::has_address( $post ) ? (string) get_permalink( $post ) : '';
	}

	/**
	 * Returns the row cover payload used in row responses.
	 *
	 * @param WP_Post $post Row post object.
	 * @return array{id:int,url:string,alt:string}|null
	 */
	private function cover_data_for_post( WP_Post $post ): ?array {
		$cover_id = (int) get_post_thumbnail_id( $post );
		if ( $cover_id < 1 ) {
			return null;
		}

		$cover_src = wp_get_attachment_image_src( $cover_id, 'large' );
		if ( ! is_array( $cover_src ) ) {
			$cover_src = wp_get_attachment_image_src( $cover_id, 'full' );
		}
		if ( ! is_array( $cover_src ) || empty( $cover_src[0] ) ) {
			return null;
		}

		return array(
			'id'  => $cover_id,
			'url' => $cover_src[0],
			'alt' => (string) get_post_meta( $cover_id, '_wp_attachment_image_alt', true ),
		);
	}

	/**
	 * Reads the IDs stored in a files or person field, in their saved order.
	 *
	 * @param int $row_id   Row post ID.
	 * @param int $field_id Files or person field post ID.
	 * @return int[]
	 */
	private function stored_ids( int $row_id, int $field_id ): array {
		return array_values(
			array_filter(
				array_map( 'intval', get_post_meta( $row_id, Relations::meta_key( $field_id ), false ) ),
				static fn( int $id ): bool => $id > 0
			)
		);
	}

	/**
	 * Returns display data for the attachments in a files field. Attachments
	 * that are gone or trashed are left out. Files follow the row, like its
	 * cover: anyone who can see the row sees them. Who may attach a file is
	 * checked when the field is saved.
	 *
	 * @param int[] $ids Attachment IDs, in the order they show.
	 * @return array<int,array{id:int,url:string,thumbnail:string,preview:string,filename:string,mime:string,alt:string}>
	 */
	public static function format_files( array $ids ): array {
		$files = array();
		foreach ( $ids as $attachment_id ) {
			$attachment = get_post( $attachment_id );
			if ( ! $attachment instanceof WP_Post
				|| 'attachment' !== $attachment->post_type
				|| 'trash' === $attachment->post_status ) {
				continue;
			}
			$url = wp_get_attachment_url( $attachment_id );
			if ( ! is_string( $url ) || '' === $url ) {
				continue;
			}
			// Images and files with a generated preview (PDFs) both have one.
			$thumbnail = wp_get_attachment_image_url( $attachment_id, 'thumbnail' );
			// Card previews only show images.
			$preview = wp_attachment_is_image( $attachment_id ) ? wp_get_attachment_image_url( $attachment_id, 'large' ) : false;
			$file    = get_attached_file( $attachment_id );
			$files[] = array(
				'id'        => $attachment_id,
				'url'       => $url,
				'thumbnail' => is_string( $thumbnail ) ? $thumbnail : '',
				'preview'   => is_string( $preview ) ? $preview : '',
				'filename'  => is_string( $file ) && '' !== $file ? wp_basename( $file ) : $attachment->post_title,
				'mime'      => (string) $attachment->post_mime_type,
				'alt'       => (string) get_post_meta( $attachment_id, '_wp_attachment_image_alt', true ),
			);
		}
		return $files;
	}

	/**
	 * Formats a person value as the people it names: users in stored order,
	 * then guests (people without an account), with `id` 0 and `guest`
	 * true. Users that no longer exist are left out.
	 *
	 * @param int[]                                       $ids     User IDs.
	 * @param array<int,array{name:string,email?:string}> $guests  Guests.
	 * @param bool                                        $avatars Whether users carry their avatar.
	 * @param bool                                        $emails  Whether guests carry their email.
	 * @return array<int,array{id:int,name:string,avatar:string,guest?:bool,email?:string}>
	 */
	public static function format_people( array $ids, array $guests, bool $avatars = true, bool $emails = false ): array {
		$people = array();
		foreach ( $ids as $user_id ) {
			$user = get_userdata( $user_id );
			if ( $user instanceof WP_User ) {
				$people[] = $avatars ? People::format( $user ) : array(
					'id'     => (int) $user->ID,
					'name'   => (string) $user->display_name,
					'avatar' => '',
				);
			}
		}
		foreach ( $guests as $guest ) {
			$person = array(
				'id'     => 0,
				'guest'  => true,
				'name'   => $guest['name'],
				'avatar' => '',
			);
			if ( $emails && isset( $guest['email'] ) ) {
				$person['email'] = $guest['email'];
			}
			$people[] = $person;
		}
		return $people;
	}

	/**
	 * Formats the person value of a row.
	 *
	 * @param int                   $row_id   Row post ID.
	 * @param int                   $field_id Person field post ID.
	 * @param RowFormatContext|null $ctx      Formatting context, which says whether avatars and emails show.
	 * @return array<int,array{id:int,name:string,avatar:string,guest?:bool,email?:string}>
	 */
	private function format_person_value( int $row_id, int $field_id, ?RowFormatContext $ctx = null ): array {
		return self::format_people(
			$this->stored_ids( $row_id, $field_id ),
			PersonGuests::read( $row_id, $field_id ),
			$ctx?->person_avatars ?? true,
			$ctx?->guest_emails ?? false
		);
	}

	/**
	 * Whether person values in this response carry avatars. The editor always
	 * shows them; published pages follow the person mentions setting.
	 *
	 * @param WP_REST_Request|null $request REST request being answered.
	 */
	private function person_avatars_for( ?WP_REST_Request $request ): bool {
		return null === $request
			|| 'view' !== (string) $request->get_param( 'context' )
			|| Features::PERSON_MENTIONS_AVATAR === ( new Features() )->public_person_mentions();
	}

	/**
	 * Returns the formatter context shared by rows in one core REST request.
	 *
	 * @param WP_REST_Request|null $request       REST request used to prepare the post.
	 * @param int                  $collection_id Collection post ID.
	 * @param int[]                $field_ids     Field IDs in the collection.
	 */
	private function row_format_context_for_collection(
		?WP_REST_Request $request,
		int $collection_id,
		array $field_ids
	): RowFormatContext {
		$contexts = null !== $request && isset( $this->rest_prepare_format_contexts[ $request ] )
			? $this->rest_prepare_format_contexts[ $request ]
			: array();
		$ctx      = $contexts[ $collection_id ] ?? new RowFormatContext();

		$ctx->person_avatars  = $this->person_avatars_for( $request );
		$ctx->guest_emails    = null !== $request && 'edit' === (string) $request->get_param( 'context' );
		$ctx->public_view     = ! $ctx->guest_emails;
		$ctx->live_formulas ??= $ctx->public_view ? new LiveValues() : LiveValues::for_editor( $field_ids );
		foreach ( $field_ids as $field_id ) {
			if ( ! isset( $ctx->field_types[ $field_id ] ) ) {
				$ctx->field_types[ $field_id ] = (string) get_post_meta( $field_id, 'type', true );
			}
		}

		if ( null !== $request ) {
			$contexts[ $collection_id ]                     = $ctx;
			$this->rest_prepare_format_contexts[ $request ] = $contexts;
		}

		return $ctx;
	}

	/**
	 * Formats stored meta for the field's current type. Values that no longer
	 * fit the type render empty, but the raw meta stays on disk so changing the
	 * type back can show it again.
	 *
	 * @param int    $row_id     Row post ID.
	 * @param int    $field_id   Field post ID.
	 * @param string $field_type Cortext field type.
	 * @param bool   $is_multi   Whether the field allows multiple meta rows.
	 * @return mixed
	 */
	private function format_typed_value( int $row_id, int $field_id, string $field_type, bool $is_multi ) {
		$key = "field-{$field_id}";

		if ( 'multiselect' === $field_type || 'select' === $field_type ) {
			$shown = RowsColumns::shown_values( $field_type, array_map( 'strval', get_post_meta( $row_id, $key, false ) ), $this->valid_option_values( $field_id ) );
			return 'select' === $field_type ? $shown[0] ?? '' : $shown;
		}

		$stored = $is_multi
			? get_post_meta( $row_id, $key, false )
			: get_post_meta( $row_id, $key, true );

		if ( 'number' === $field_type || UniqueIdField::TYPE === $field_type ) {
			if ( is_array( $stored ) || null === $stored || '' === $stored ) {
				return null;
			}
			return is_numeric( $stored ) ? (float) $stored : null;
		}

		if ( 'date' === $field_type || 'datetime' === $field_type ) {
			$parts = DateValue::parse( $stored, $field_type );
			return null === $parts ? '' : DateValue::join( $parts['start'], $parts['end'] );
		}

		if ( 'checkbox' === $field_type ) {
			if ( is_array( $stored ) || null === $stored || '' === $stored ) {
				return false;
			}
			return Relations::is_truthy( $stored );
		}

		if ( 'email' === $field_type ) {
			$value = is_array( $stored ) ? '' : trim( (string) $stored );
			if ( '' === $value ) {
				return '';
			}
			return false !== is_email( $value ) ? $value : '';
		}

		if ( 'url' === $field_type ) {
			$value = is_array( $stored ) ? '' : trim( (string) $stored );
			if ( '' === $value ) {
				return '';
			}
			return TextValue::is_link( $value ) ? $value : '';
		}

		if ( 'text' === $field_type ) {
			// If this used to be multiselect, show all remaining meta rows.
			$all = get_post_meta( $row_id, $key, false );
			if ( is_array( $all ) && count( $all ) > 1 ) {
				$text = implode( ', ', array_map( 'strval', $all ) );
			} else {
				$text = is_array( $stored ) ? '' : (string) $stored;
			}
			$prior_format = (string) get_post_meta( $field_id, 'prior_date_format', true );
			if ( '' !== $prior_format && '' !== trim( $text ) ) {
				$format = in_array( $prior_format, array( 'date', 'datetime' ), true )
					? ( 'date' === $prior_format ? 'Y-m-d' : DATE_RFC3339 )
					: $prior_format;
				// Plain dates are calendar days, so they're formatted in UTC
				// to keep the day. Datetimes show on the site's clock.
				$is_datetime = str_contains( $text, 'T' );
				$zone        = $is_datetime ? null : new \DateTimeZone( 'UTC' );
				$format_one  = static fn( string $value ): string => (string) wp_date( $format, (int) strtotime( $value ), $zone );
				// A former date range keeps both ends, formatted the same way.
				$parts = DateValue::parse( trim( $text ), $is_datetime ? 'datetime' : 'date' );
				if ( null !== $parts && null !== $parts['end'] ) {
					return $format_one( $parts['start'] ) . ' - ' . $format_one( $parts['end'] );
				}
				if ( false !== strtotime( trim( $text ) ) ) {
					return $format_one( trim( $text ) );
				}
			}
			return $text;
		}

		return $stored;
	}

	/**
	 * A row's formula value as the response shows it. Public reads calculate
	 * volatile formulas instead of showing the stored value.
	 *
	 * @param WP_Post               $post     Row post.
	 * @param int                   $field_id Formula field ID.
	 * @param RowFormatContext|null $ctx      Formatting context.
	 * @return mixed
	 */
	private function format_formula_value( WP_Post $post, int $field_id, ?RowFormatContext $ctx ) {
		$type = $this->formula_result_type_for( $field_id );
		if ( null === $ctx?->live_formulas || ! LiveValues::is_volatile( $field_id ) ) {
			return $this->format_typed_value( $post->ID, $field_id, $type, false );
		}

		$value = $ctx->live_formulas->value( $post, $field_id );
		if ( 'date' === $type || 'datetime' === $type ) {
			$parts = DateValue::parse( $value, $type );
			return null === $parts ? '' : DateValue::join( $parts['start'], $parts['end'] );
		}
		return match ( $type ) {
			'number' => is_numeric( $value ) ? (float) $value : null,
			'checkbox' => null !== $value && '' !== $value && Relations::is_truthy( $value ),
			default => null === $value ? '' : (string) $value,
		};
	}

	private function formula_result_type_for( int $field_id ): string {
		$type = (string) get_post_meta( $field_id, 'formula_result_type', true );
		return in_array( $type, array( 'text', 'number', 'date', 'datetime', 'checkbox' ), true ) ? $type : 'text';
	}

	private function query_needs_volatile_formula_materialization( int $collection_id, WP_REST_Request $request ): bool {
		if ( ! FormulaMaterializer::collection_has_volatile_formula( $collection_id ) ) {
			return false;
		}

		$orders = array_merge( RowsFilterQuery::sort_list( $request->get_param( 'group' ) ), RowsFilterQuery::sort_list( $request->get_param( 'sort' ) ), RowsFilterQuery::sort_list( $request->get_param( 'days' ) ) );
		if ( count( array_filter( array_column( $orders, 'field' ), array( $this, 'field_key_is_volatile_formula' ) ) ) > 0 ) {
			return true;
		}

		return $this->filters_include_volatile_formula( $request->get_param( 'filters' ) );
	}

	/**
	 * A view's group and sorts, in the order they apply, when the database
	 * can't order by one of them: a rollup, a formula calculated for the
	 * reader, or the names of files and people. Those bring their values, by
	 * row (`values`) or read from each (`value_of`).
	 *
	 * @param mixed           $group        Group, shaped like a sort.
	 * @param mixed           $sort         Sort.
	 * @param array           $field_schema Field schema from field_schema_for().
	 * @param LiveValues|null $live         Request memo, when formulas are calculated for the reader.
	 * @param bool            $public_view  Whether rollups leave out what a public read does.
	 * @return array<int,array{field:string,direction:string,values?:array<int,string>,value_of?:callable(WP_Post):mixed}>
	 */
	private function calculated_orders( mixed $group, mixed $sort, array $field_schema, ?LiveValues $live, bool $public_view ): array {
		$orders     = array_merge( RowsFilterQuery::sort_list( $group ), RowsFilterQuery::sort_list( $sort ) );
		$calculated = false;
		foreach ( $orders as $index => $order ) {
			$field = $field_schema[ $order['field'] ] ?? null;
			if ( null !== $field && RowsSortNames::has( $field ) ) {
				$orders[ $index ]['values'] = RowsSortNames::by_row( $field );
				$calculated                 = true;
				continue;
			}
			$value_of = $this->calculated_value_reader( $order['field'], $live, $public_view );
			if ( null !== $value_of ) {
				$orders[ $index ]['value_of'] = $value_of;
				$calculated                   = true;
			}
		}
		return $calculated ? $orders : array();
	}

	/**
	 * Every matching row id, ordered by values the database doesn't have. The
	 * query orders by the stored rest, and a stable sort keeps that order
	 * between equal values.
	 *
	 * @param int      $collection_id Collection post ID.
	 * @param array    $orders        From calculated_orders().
	 * @param callable $matching_ids  fn( sort ): int[], in that order.
	 * @return int[]
	 */
	private function ids_in_calculated_order( int $collection_id, array $orders, callable $matching_ids ): array {
		$is_stored = static fn( array $order ): bool => ! isset( $order['values'] ) && ! isset( $order['value_of'] );
		$ids       = $matching_ids( RowsFilterQuery::sort_from_list( array_values( array_filter( $orders, $is_stored ) ) ) );

		// A stored sort ahead of a calculated one keeps the query's order, so
		// its rows are numbered by run and only sorted within one. The ones
		// after the last calculated sort need nothing: they order what's left
		// tied.
		$last     = max( array_keys( array_filter( $orders, static fn( array $order ): bool => ! $is_stored( $order ) ) ) );
		$orders   = array_slice( $orders, 0, $last + 1 );
		$keys     = array();
		$runs     = array();
		$previous = array();
		$changed  = false;
		$from_row = array_filter( $orders, static fn( array $order ): bool => ! isset( $order['values'] ) );
		if ( count( $from_row ) > 0 ) {
			$this->each_row_with_links(
				$collection_id,
				$ids,
				function ( WP_Post $post ) use ( $from_row, &$keys, &$runs, &$previous, &$changed ): void {
					$changed = false;
					foreach ( $from_row as $index => $order ) {
						if ( isset( $order['value_of'] ) ) {
							// A range of dates goes by its start, then its end.
							$value                       = $order['value_of']( $post );
							$keys[ $index ][ $post->ID ] = is_array( $value ) ? self::as_stored( $value )[0] ?? null : $value;
							continue;
						}
						$value                       = $this->stored_order_value( $post, $order['field'] );
						$changed                     = $changed || ( array_key_exists( $index, $previous ) && $value !== $previous[ $index ] );
						$runs[ $index ]              = ( $runs[ $index ] ?? 0 ) + ( $changed ? 1 : 0 );
						$previous[ $index ]          = $value;
						$keys[ $index ][ $post->ID ] = $runs[ $index ];
					}
				}
			);
		}
		$compare_by = array();
		foreach ( $orders as $index => $order ) {
			$compare_by[] = array( $order['values'] ?? $keys[ $index ] ?? array(), 'desc' === $order['direction'] && ! $is_stored( $order ) );
		}

		usort(
			$ids,
			static function ( int $a, int $b ) use ( $compare_by ): int {
				foreach ( $compare_by as list( $values, $desc ) ) {
					$compare = self::compare_live_values( $values[ $a ] ?? null, $values[ $b ] ?? null, $desc );
					if ( 0 !== $compare ) {
						return $compare;
					}
				}
				return 0;
			}
		);
		return $ids;
	}

	/**
	 * Row ids in a sort by values the database doesn't have, or null when it
	 * can order them all by itself.
	 *
	 * @param int      $collection_id Collection post ID.
	 * @param mixed    $sort          Sort.
	 * @param array    $field_schema  Field schema from field_schema_for().
	 * @param callable $matching_ids  fn( sort ): int[], in that order.
	 * @return int[]|null
	 */
	public function row_ids_in_calculated_order( int $collection_id, mixed $sort, array $field_schema, callable $matching_ids ): ?array {
		$live   = LiveValues::for_editor( Document::collection_field_ids( $collection_id ) );
		$orders = $this->calculated_orders( null, $sort, $field_schema, $live, false );
		return count( $orders ) === 0 ? null : $this->ids_in_calculated_order( $collection_id, $orders, $matching_ids );
	}

	/**
	 * Reads a row's value for a property that isn't stored: a rollup, or a
	 * formula calculated for the reader. Null for the ones the database has.
	 *
	 * @param string          $field_key   Field key.
	 * @param LiveValues|null $live        Request memo, when formulas are calculated for the reader.
	 * @param bool            $public_view Whether rollups leave out what a public read does.
	 * @return (callable(WP_Post):mixed)|null
	 */
	private function calculated_value_reader( string $field_key, ?LiveValues $live, bool $public_view ): ?callable {
		$field_id = $this->field_id_from_key( $field_key );
		if ( 'rollup' === $this->field_type_of_key( $field_key ) ) {
			$ctx                = new RowFormatContext();
			$ctx->live_formulas = $live;
			$ctx->public_view   = $public_view;
			return fn( WP_Post $post ): mixed => $this->compute_rollup_value( $post->ID, $field_id, $ctx );
		}
		return null !== $live && $this->field_key_is_volatile_formula( $field_key )
			? static fn( WP_Post $post ): mixed => $live->value( $post, $field_id )
			: null;
	}

	/**
	 * Values of a property that isn't stored, by row and as they would be
	 * stored. Null for the ones the database has.
	 *
	 * @param string          $field_key     Field key.
	 * @param int             $collection_id Collection post ID.
	 * @param int[]           $ids           Row IDs.
	 * @param LiveValues|null $live          Request memo, when formulas are calculated for the reader.
	 * @param bool            $public_view   Whether rollups leave out what a public read does.
	 * @return array<int,string[]>|null
	 */
	private function calculated_values( string $field_key, int $collection_id, array $ids, ?LiveValues $live, bool $public_view ): ?array {
		$value_of = $this->calculated_value_reader( $field_key, $live, $public_view );
		if ( null === $value_of ) {
			return null;
		}
		$values = array();
		$this->each_row_with_links(
			$collection_id,
			$ids,
			static function ( WP_Post $post ) use ( $value_of, &$values ): void {
				$values[ $post->ID ] = self::as_stored( $value_of( $post ) );
			}
		);
		return $values;
	}

	/**
	 * Swaps a filter on a property that isn't stored for the rows whose value
	 * matches it.
	 *
	 * @param int                     $collection_id Collection post ID.
	 * @param string[]                $row_statuses  Statuses this reader sees.
	 * @param callable(WP_Post):mixed $value_of      Calculates a row's value.
	 * @param array                   $clause        Clause compiled for a stored value.
	 * @return array SQL clause on the row ID.
	 */
	private function calculated_filter_clause( int $collection_id, array $row_statuses, callable $value_of, array $clause ): array {
		global $wpdb;

		$query    = new WP_Query(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => $row_statuses,
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'orderby'        => 'ID',
				'order'          => 'ASC',
				'no_found_rows'  => true,
				'tax_query'      => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => array( Relations::trait_term_id_for_collection( $collection_id ) ),
					),
				),
			)
		);
		$matching = array();
		$this->each_row_with_links(
			$collection_id,
			array_map( 'intval', $query->posts ),
			static function ( WP_Post $post ) use ( $value_of, $clause, &$matching ): void {
				if ( RowsMetaQuery::clause_matches( $clause, self::as_stored( $value_of( $post ) ) ) ) {
					$matching[] = $post->ID;
				}
			}
		);

		return count( $matching ) === 0 ? RowsFilterQuery::nothing_clause() : array(
			'key'   => RowsMetaQuery::SQL_KEY,
			'value' => "{$wpdb->posts}.ID IN (" . implode( ',', $matching ) . ')',
		);
	}

	/**
	 * A calculated value as the meta values it would be stored as.
	 *
	 * @param mixed $value Value, or several: documents, options, or the start and end of a range.
	 * @return string[]
	 */
	private static function as_stored( mixed $value ): array {
		if ( is_array( $value ) && array_key_exists( 'start', $value ) ) {
			$value = implode( '/', array_filter( array( $value['start'], $value['end'] ) ) );
		}
		$values = array();
		foreach ( is_array( $value ) ? $value : array( $value ) as $item ) {
			$item = is_array( $item ) ? $item['id'] ?? null : $item;
			if ( null !== $item && '' !== $item ) {
				$values[] = is_bool( $item ) ? ( $item ? '1' : '' ) : (string) $item;
			}
		}
		return $values;
	}

	/**
	 * Calls $each with every row, loading rows in chunks with the documents
	 * they link to and dropping them from the cache once read, so memory
	 * stays flat however many rows there are.
	 *
	 * @param int                    $collection_id Collection post ID.
	 * @param int[]                  $ids           Row IDs.
	 * @param callable(WP_Post):void $each          Called once per row.
	 */
	private function each_row_with_links( int $collection_id, array $ids, callable $each ): void {
		$links              = new RowFormatContext();
		$links->field_types = $this->field_types_map( Document::collection_field_ids( $collection_id ) );
		foreach ( array_chunk( $ids, 500 ) as $chunk ) {
			_prime_post_caches( $chunk, false, true );
			$posts = array_map( 'get_post', $chunk );
			_prime_post_caches( $this->collect_related_row_ids( $posts, array_keys( $links->field_types ), $links ), false, true );
			array_map( $each, $posts );
			wp_cache_delete_multiple( $chunk, 'posts' );
			wp_cache_delete_multiple( $chunk, 'post_meta' );
		}
	}

	/**
	 * The value a stored sort or grouping orders a row by, the same for rows
	 * the query leaves tied: names and text count without case.
	 *
	 * @param WP_Post $post      Row.
	 * @param string  $field_key Field key.
	 */
	private function stored_order_value( WP_Post $post, string $field_key ): string {
		$column   = RowsSystemFields::ORDER_COLUMNS[ $field_key ] ?? null;
		$field_id = $this->field_id_from_key( $field_key );
		$type     = $field_id > 0 ? (string) get_post_meta( $field_id, 'type', true ) : '';
		$value    = match ( true ) {
			null !== $column => $post->{$column},
			'created_by' === $field_key => $this->display_name_for( (int) $post->post_author ),
			'modified_by' === $field_key => $this->display_name_for( DocumentLastEditor::user_id( $post ) ),
			'relation' === $type => (string) get_post( $this->visible_relation_values( $post->ID, $field_id )[0] ?? -1 )?->post_title,
			'multiselect' === $type => OptionOrder::first( array_map( 'strval', get_post_meta( $post->ID, $field_key, false ) ), $field_id ),
			default => (string) get_post_meta( $post->ID, $field_key, true ),
		};
		return is_numeric( $value ) ? (string) (float) $value : mb_strtolower( $value );
	}

	/**
	 * Orders two calculated values the way the stored-value sort does: empty
	 * last in both directions, numbers by value, text without case.
	 *
	 * @param mixed $a    First value.
	 * @param mixed $b    Second value.
	 * @param bool  $desc Descending.
	 */
	public static function compare_live_values( mixed $a, mixed $b, bool $desc ): int {
		$a_empty = null === $a || '' === $a;
		$b_empty = null === $b || '' === $b;
		if ( $a_empty || $b_empty ) {
			return $a_empty <=> $b_empty;
		}
		$compare = is_string( $a ) || is_string( $b ) ? strcasecmp( (string) $a, (string) $b ) : $a <=> $b;
		return $desc ? -$compare : $compare;
	}

	private function filters_include_volatile_formula( mixed $filters ): bool {
		if ( ! is_array( $filters ) ) {
			return false;
		}

		if ( isset( $filters['field'] ) && $this->field_key_is_volatile_formula( (string) $filters['field'] ) ) {
			return true;
		}

		foreach ( $filters as $filter ) {
			if ( is_array( $filter ) && $this->filters_include_volatile_formula( $filter ) ) {
				return true;
			}
		}
		return false;
	}

	private function field_key_is_volatile_formula( string $field_key ): bool {
		if ( ! str_starts_with( $field_key, 'field-' ) ) {
			return false;
		}

		$field_id = $this->field_id_from_key( $field_key );
		return $field_id > 0 && LiveValues::is_volatile( $field_id );
	}

	private function field_type_of_key( string $field_key ): string {
		$field_id = $this->field_id_from_key( $field_key );
		return $field_id > 0 ? (string) get_post_meta( $field_id, 'type', true ) : '';
	}

	private function field_id_from_key( string $field_key ): int {
		if ( 1 !== preg_match( '/^field-(\d+)$/', $field_key, $matches ) ) {
			return 0;
		}
		return (int) $matches[1];
	}

	/**
	 * Reads valid values for a select or multiselect field.
	 *
	 * @param int $field_id Field post ID whose options should be read.
	 * @return string[]
	 */
	private function valid_option_values( int $field_id ): array {
		$raw = (string) get_post_meta( $field_id, 'options', true );
		if ( '' === $raw ) {
			return array();
		}
		$decoded = json_decode( $raw, true );
		if ( ! is_array( $decoded ) ) {
			return array();
		}
		$values = array();
		foreach ( $decoded as $entry ) {
			if ( is_array( $entry ) && isset( $entry['value'] ) ) {
				$value = trim( (string) $entry['value'] );
				if ( '' !== $value ) {
					$values[] = $value;
				}
			}
		}
		return $values;
	}

	/**
	 * Formats a GMT MySQL datetime as RFC3339 with explicit UTC offset.
	 *
	 * `mysql_to_rfc3339` strips the timezone, leaving the client to guess
	 * whether the value is local or UTC. Since `_gmt` columns are always
	 * UTC, render them as `+00:00` so the client formats them correctly.
	 *
	 * @param string|null $mysql_gmt MySQL datetime string in UTC.
	 * @return string RFC3339 string, or empty string if the input is empty.
	 */
	private function format_gmt_date( ?string $mysql_gmt ): string {
		if ( ! $mysql_gmt || '0000-00-00 00:00:00' === $mysql_gmt ) {
			return '';
		}
		$timestamp = strtotime( $mysql_gmt . ' UTC' );
		return false === $timestamp ? '' : gmdate( DATE_RFC3339, $timestamp );
	}

	/**
	 * Resolves a user ID to a display name, or empty string when missing.
	 *
	 * Reads from the WP user object cache primed by `prime_user_cache` so
	 * row pages stay at two user-related queries regardless of row count.
	 *
	 * @param int $user_id User ID to resolve.
	 * @return string Display name, or empty string when the user is missing.
	 */
	private function display_name_for( int $user_id ): string {
		if ( $user_id < 1 ) {
			return '';
		}
		$user = get_userdata( $user_id );
		return $user ? (string) $user->display_name : '';
	}

	/**
	 * Pre-populates the user object cache with every author, last editor and
	 * person value referenced by the current row page, so per-row
	 * `get_userdata` calls in `format_row` resolve from cache. Without this,
	 * display name lookup is N+1 on cold caches; with it, two batch queries
	 * cover any row count.
	 *
	 * @param WP_Post[]        $posts Posts in the current row page.
	 * @param RowFormatContext $ctx   Formatting context with the field types.
	 */
	private function prime_user_cache( array $posts, RowFormatContext $ctx ): void {
		if ( count( $posts ) === 0 ) {
			return;
		}

		$person_field_ids = array_keys( $ctx->field_types, 'person', true );
		$ids              = array();
		foreach ( $posts as $post ) {
			$ids[] = (int) $post->post_author;
			$ids[] = DocumentLastEditor::user_id( $post );
			foreach ( $person_field_ids as $field_id ) {
				array_push( $ids, ...$this->stored_ids( (int) $post->ID, (int) $field_id ) );
			}
		}

		$ids = array_values( array_unique( array_filter( $ids ) ) );
		if ( count( $ids ) > 0 ) {
			cache_users( $ids );
		}
	}

	/**
	 * Builds collection metadata for the app.
	 *
	 * `detail_layout` is the order and visibility of the properties a row
	 * shows on its page, and `can_add_rows` says whether the user can create
	 * documents in the collection.
	 *
	 * @param WP_Post $collection Collection post.
	 * @return array{id:int,title:array{raw:string,rendered:string},manual_order_seeded:bool,detail_layout:array,sub_items:array{parent_field:string,children_field:string}|null,can_add_rows:bool}
	 */
	private function collection_definition( WP_Post $collection ): array {
		$manual_order = new RowsManualOrder();
		return array(
			'id'                  => $collection->ID,
			'title'               => array(
				'raw'      => $collection->post_title,
				'rendered' => $collection->post_title,
			),
			'manual_order_seeded' => $manual_order->is_seeded( $collection->ID ),
			'detail_layout'       => Document::sanitize_detail_layout(
				get_post_meta( $collection->ID, 'cortext_detail_layout', true )
			),
			'sub_items'           => SubItems::definition( $collection->ID ),
			'can_add_rows'        => Document::can_add_rows( $collection->ID ),
		);
	}

	/**
	 * Builds lightweight field definitions for the response.
	 *
	 * @param int[] $field_ids    Field post IDs.
	 * @param array $field_schema Row-query schema, for each field's sort support.
	 * @return array<int, array{id: int, label: string, type: string, description: string, options: string|null, formulaResultType: ?string, idPrefix: ?string, fullAddress: bool, statusGroups: bool, sortable: bool}>
	 */
	private function field_definitions( array $field_ids, array $field_schema ): array {
		$definitions = array();
		foreach ( $field_ids as $field_id ) {
			$field = get_post( $field_id );
			if ( ! $field ) {
				continue;
			}
			$type    = (string) get_post_meta( $field_id, 'type', true );
			$options = get_post_meta( $field_id, 'options', true );

			$definitions[] = array(
				'id'                => $field_id,
				'label'             => $field->post_title,
				'type'              => $type,
				'description'       => (string) get_post_meta( $field_id, 'description', true ),
				'options'           => empty( $options ) ? null : $options,
				'formulaResultType' => 'formula' === $type ? $this->formula_result_type_for( $field_id ) : null,
				'idPrefix'          => UniqueIdField::TYPE === $type ? (string) get_post_meta( $field_id, UniqueIdField::PREFIX_META, true ) : null,
				'fullAddress'       => UrlTitle::TYPE === $type && ! UrlTitle::is_shown( $field_id ),
				'statusGroups'      => 'select' === $type && OptionGroups::is_status( $field_id ),
				'sortable'          => ! empty( $field_schema[ "field-{$field_id}" ]['sortable'] ),
			);
		}
		return $definitions;
	}
}
