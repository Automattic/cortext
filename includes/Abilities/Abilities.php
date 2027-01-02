<?php
/**
 * Registers what Cortext can do with the WordPress Abilities API.
 *
 * Each ability runs the same code as the REST endpoint behind it, so the
 * command palette, AI tools and the API get the same results and the same
 * permission checks.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Abilities;

use Cortext\Documents;
use Cortext\FieldValues\PlaceValue;
use Cortext\PostType\Document;
use Cortext\Rest\RowsFilterQuery;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;
use WP_Post;
use WP_REST_Request;

defined( 'ABSPATH' ) || exit;

final class Abilities {

	public const CATEGORY = 'cortext';

	public const READ_ONLY = array(
		'annotations'  => array(
			'readonly'    => true,
			'destructive' => false,
			'idempotent'  => true,
		),
		'show_in_rest' => true,
	);

	/** What a collection comes with, besides its ID, when no fields are asked for. */
	private const COLLECTION_FIELDS = array( 'title', 'path', 'parent', 'icon', 'kind_of' );

	public function register(): void {
		add_action( 'wp_abilities_api_categories_init', array( $this, 'register_category' ) );
		add_action( 'wp_abilities_api_init', array( $this, 'register_abilities' ) );
	}

	public function register_category(): void {
		wp_register_ability_category(
			self::CATEGORY,
			array(
				'label'       => __( 'Cortext', 'cortext' ),
				'description' => __( 'Find, read and change documents and collections in Cortext.', 'cortext' ),
			)
		);
	}

	public function register_abilities(): void {
		$pagination_input = array(
			'type'                 => 'object',
			'properties'           => array(
				'page'     => array(
					'type'    => 'integer',
					'minimum' => 1,
				),
				'per_page' => array(
					'type'    => 'integer',
					'minimum' => 1,
					'maximum' => 100,
				),
			),
			'additionalProperties' => false,
		);
		$pagination       = array(
			'type'       => 'object',
			'properties' => array(
				'total'       => array( 'type' => 'integer' ),
				'total_pages' => array( 'type' => 'integer' ),
			),
		);

		wp_register_ability(
			'cortext/documents-query',
			array(
				'label'               => __( 'Search documents', 'cortext' ),
				'description'         => __( 'Finds documents, collections included, by title or content. Without a search term, returns the most recently changed documents first.', 'cortext' ),
				'category'            => self::CATEGORY,
				'input_schema'        => array(
					'type'                 => 'object',
					'properties'           => array(
						'search'     => array(
							'type'        => 'string',
							'description' => __( 'Words to look for in titles and content.', 'cortext' ),
						),
						'pagination' => $pagination_input,
					),
					'additionalProperties' => false,
					'default'              => array(),
				),
				'output_schema'       => array(
					'type'       => 'object',
					'properties' => array(
						'items'      => array(
							'type'  => 'array',
							'items' => array( 'type' => 'object' ),
						),
						'pagination' => $pagination,
					),
				),
				'execute_callback'    => array( $this, 'search_documents' ),
				'permission_callback' => array( $this, 'can_read' ),
				'meta'                => self::READ_ONLY,
			)
		);

		wp_register_ability(
			'cortext/collections-query',
			array(
				'label'               => __( 'List collections', 'cortext' ),
				'description'         => __( 'Lists collections, all in one page. Each one also lists the ones it is a kind of: its documents belong to those too and take their properties. Add "properties" to fields, and the IDs of the collections you need to where.ids, to get the keys of their properties, and how each one can be sorted and filtered.', 'cortext' ),
				'category'            => self::CATEGORY,
				'input_schema'        => array(
					'type'                 => 'object',
					'properties'           => array(
						'where'  => array(
							'type'                 => 'object',
							'properties'           => array(
								'ids' => array(
									'type'        => 'array',
									'uniqueItems' => true,
									'minItems'    => 1,
									'items'       => array(
										'type'    => 'integer',
										'minimum' => 1,
									),
									'description' => __( 'Limit the list to these collection IDs.', 'cortext' ),
								),
							),
							'additionalProperties' => false,
						),
						'fields' => array(
							'type'        => 'array',
							'uniqueItems' => true,
							'items'       => array(
								'type' => 'string',
								'enum' => array( 'id', ...self::COLLECTION_FIELDS, 'properties' ),
							),
							'description' => __( 'Limit each collection to these fields. The id is always included. If omitted or empty, everything except properties is returned.', 'cortext' ),
						),
					),
					'additionalProperties' => false,
					'default'              => array(),
				),
				'output_schema'       => array(
					'type'       => 'object',
					'properties' => array(
						'items'      => array(
							'type'  => 'array',
							'items' => array(
								'type'       => 'object',
								'properties' => array(
									'id'         => array( 'type' => 'integer' ),
									'title'      => array( 'type' => 'string' ),
									'path'       => array( 'type' => 'string' ),
									'parent'     => array( 'type' => 'integer' ),
									'icon'       => array(
										'type'        => 'string',
										'description' => __( 'The icon as the document stores it, as JSON. Left out when it has none.', 'cortext' ),
									),
									'kind_of'    => array(
										'type'  => 'array',
										'items' => array( 'type' => 'integer' ),
									),
									'properties' => array(
										'type'  => 'array',
										'items' => array( 'type' => 'object' ),
									),
								),
							),
						),
						'pagination' => $pagination,
					),
				),
				'execute_callback'    => array( $this, 'list_collections' ),
				'permission_callback' => array( $this, 'can_read' ),
				'meta'                => self::READ_ONLY,
			)
		);

		wp_register_ability(
			'cortext/collection-documents-query',
			array(
				'label'               => __( 'Query a collection\'s documents', 'cortext' ),
				'description'         => __( 'Returns the documents in a collection with their property values. They can be searched, filtered and sorted by its properties, whose keys cortext/collections-query returns when its fields include "properties".', 'cortext' ),
				'category'            => self::CATEGORY,
				'input_schema'        => array(
					'type'                 => 'object',
					'properties'           => array(
						'collection' => array(
							'type'        => 'integer',
							'description' => __( 'ID of the collection.', 'cortext' ),
						),
						'search'     => array(
							'type'        => 'string',
							'description' => __( 'Words to look for in the title and text properties.', 'cortext' ),
						),
						'filters'    => array(
							'type'        => 'array',
							'description' => __( 'Filters that all have to match. A filter is { field, operator, value }, where field is a property key and operator is one the property takes. Use { relation: "AND" | "OR", filters: [...] } to group them. A date also takes a value that moves with today: relative:today, relative:tomorrow, relative:this_week, relative:past_7_days, relative:next_2_weeks, relative:3_months_ago or relative:1_days_from_now. A person also takes "me".', 'cortext' ),
							'items'       => array( 'type' => 'object' ),
						),
						'sort'       => array(
							'type'       => 'object',
							'properties' => array(
								'field'     => array( 'type' => 'string' ),
								'direction' => array(
									'type' => 'string',
									'enum' => array( 'asc', 'desc' ),
								),
								'then'      => array(
									'type'        => 'array',
									'description' => __( 'More sorts, each for the documents the ones before it leave tied.', 'cortext' ),
									'items'       => array( 'type' => 'object' ),
								),
							),
						),
						'pagination' => $pagination_input,
					),
					'required'             => array( 'collection' ),
					'additionalProperties' => false,
				),
				'output_schema'       => array(
					'type'       => 'object',
					'properties' => array(
						'items'      => array(
							'type'  => 'array',
							'items' => array( 'type' => 'object' ),
						),
						'pagination' => $pagination,
						'collection' => array( 'type' => 'object' ),
						'fields'     => array(
							'type'        => 'array',
							'description' => __( 'Properties of the collection. The options of a select or multiselect list the values it takes.', 'cortext' ),
						),
					),
				),
				'execute_callback'    => array( $this, 'query_rows' ),
				'permission_callback' => array( $this, 'can_read' ),
				'meta'                => self::READ_ONLY,
			)
		);
	}

	/**
	 * Same gate as the `/cortext/v1/documents` and `/cortext/v1/rows` editor
	 * reads. `Documents::list()` relies on it before skipping per-document
	 * checks for users who can edit every document.
	 */
	public function can_read(): bool {
		return current_user_can( Document::CAPABILITY );
	}

	/**
	 * Lists documents through the same query as `/cortext/v1/documents`.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array{items: array<int,array<string,mixed>>, pagination: array{total: int, total_pages: int}}
	 */
	public function search_documents( array $input ): array {
		$per_page = (int) ( $input['pagination']['per_page'] ?? Documents::DEFAULT_PER_PAGE );
		$result   = ( new Documents() )->list(
			array(
				'include_excerpt' => true,
				'search'          => $input['search'] ?? '',
			) + ( $input['pagination'] ?? array() )
		);

		return self::page_of( $result['documents'], $result['total'], (int) ceil( $result['total'] / $per_page ) );
	}

	/**
	 * Lists the collections the user can edit, with the ones each is a kind of
	 * that the user can edit too. Archived and trashed collections are left out,
	 * as in search.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array{items: array<int,array<string,mixed>>, pagination: array{total: int, total_pages: int}}
	 */
	public function list_collections( array $input ): array {
		$fields         = empty( $input['fields'] ) ? self::COLLECTION_FIELDS : $input['fields'];
		$has_properties = in_array( 'properties', $fields, true );
		$collection_ids = TraitTaxonomy::all_trait_ids();
		_prime_post_caches( $collection_ids, false, true );

		$posts = array();
		foreach ( $collection_ids as $collection_id ) {
			$post = get_post( $collection_id );
			if (
				$post instanceof WP_Post
				&& in_array( $post->post_status, Documents::DEFAULT_STATUSES, true )
				&& current_user_can( 'edit_post', $collection_id )
			) {
				$posts[] = $post;
			}
		}

		// Before the list is narrowed, so `kind_of` doesn't depend on `where`.
		$listed_ids = wp_list_pluck( $posts, 'ID' );
		if ( isset( $input['where']['ids'] ) ) {
			$ids   = array_map( 'intval', $input['where']['ids'] );
			$posts = array_filter( $posts, static fn( WP_Post $post ): bool => in_array( $post->ID, $ids, true ) );
		}

		if ( $has_properties ) {
			$field_ids = array();
			foreach ( $posts as $post ) {
				$field_ids = array_merge( $field_ids, Document::collection_field_ids( $post->ID ) );
			}
			_prime_post_caches( $field_ids, false, true );
		}

		$documents   = new Documents();
		$rows_query  = new RowsFilterQuery();
		$collections = array();

		foreach ( $posts as $post ) {
			$collection_id = $post->ID;
			$collection    = $documents->format_document( $post );
			if ( null === $collection ) {
				continue;
			}

			$collection['kind_of'] = array_values( array_intersect( TraitHierarchy::ancestors( $collection_id ), $listed_ids ) );
			if ( $has_properties ) {
				$collection['properties'] = $this->properties_for( $rows_query, $collection_id );
			}
			$collections[] = array_intersect_key( $collection, array_flip( array( 'id', ...$fields ) ) );
		}

		$total = count( $collections );

		return self::page_of( $collections, $total, min( 1, $total ) );
	}

	/**
	 * A page of results, in the shape core's query abilities return.
	 *
	 * @param array<int,array<string,mixed>> $items       Results on this page.
	 * @param int                            $total       Results on every page.
	 * @param int                            $total_pages Number of pages.
	 * @return array{items: array<int,array<string,mixed>>, pagination: array{total: int, total_pages: int}}
	 */
	private static function page_of( array $items, int $total, int $total_pages ): array {
		return array(
			'items'      => $items,
			'pagination' => array(
				'total'       => $total,
				'total_pages' => $total_pages,
			),
		);
	}

	/**
	 * Runs the `/cortext/v1/rows` route, so its validation, filters and
	 * permission gate stay the only ones.
	 *
	 * @param array<string,mixed> $input Ability input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function query_rows( array $input ) {
		$params = array(
			'trait'   => (int) $input['collection'],
			'context' => 'edit',
		) + ( $input['pagination'] ?? array() ) + array_diff_key( $input, array_flip( array( 'collection', 'pagination' ) ) );

		$result = self::dispatch( 'GET', '/cortext/v1/rows', $params );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		return self::page_of( $result['rows'], $result['total'], $result['totalPages'] )
			+ array_diff_key( $result, array_flip( array( 'rows', 'total', 'totalPages' ) ) );
	}

	/**
	 * Runs a REST route in the current request, so its permission checks,
	 * validation and hooks apply as they do for the app.
	 *
	 * @param string              $method HTTP method.
	 * @param string              $route  Route path.
	 * @param array<string,mixed> $params Query params for GET, body params otherwise.
	 * @return mixed|WP_Error Response data, or the route's error.
	 */
	public static function dispatch( string $method, string $route, array $params = array() ) {
		$request = new WP_REST_Request( $method, $route );
		if ( 'GET' === $method ) {
			$request->set_query_params( $params );
		} else {
			$request->set_body_params( $params );
		}

		$response = rest_do_request( $request );
		if ( $response->is_error() ) {
			return $response->as_error();
		}

		return $response->get_data();
	}

	/**
	 * The keys `collection-documents-query` takes in `filters` and `sort`, with
	 * the operators each one accepts. Manual order is left out: it only means
	 * something in the table. A place also gives the key its coordinates are
	 * saved under.
	 *
	 * @param RowsFilterQuery $rows_query    Shared query, so field schemas are read once.
	 * @param int             $collection_id Collection post ID.
	 * @return array<int,array<string,mixed>>
	 */
	private function properties_for( RowsFilterQuery $rows_query, int $collection_id ): array {
		$system_labels = array(
			'title'       => __( 'Title', 'cortext' ),
			'created_at'  => __( 'Created', 'cortext' ),
			'created_by'  => __( 'Created by', 'cortext' ),
			'modified_at' => __( 'Last edited', 'cortext' ),
			'modified_by' => __( 'Last edited by', 'cortext' ),
		);
		$properties    = array();

		foreach ( $rows_query->field_schema_for( $collection_id ) as $key => $field ) {
			if ( 'manual' === $key ) {
				continue;
			}

			$properties[] = array(
				'key'        => $key,
				'label'      => $system_labels[ $key ] ?? get_post_field( 'post_title', $field['id'] ),
				'type'       => $field['type'],
				'sortable'   => $field['sortable'],
				'filterable' => $field['filterable'],
				'operators'  => $field['operators'],
			);
			if ( PlaceValue::TYPE === get_post_meta( $field['id'], 'type', true ) ) {
				$properties[ array_key_last( $properties ) ] += array(
					'coords_key'  => PlaceValue::coords_key( $field['id'] ),
					'address_key' => PlaceValue::address_key( $field['id'] ),
				);
			}
		}

		return $properties;
	}
}
