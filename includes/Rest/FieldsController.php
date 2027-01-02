<?php
/**
 * REST endpoints for creating and duplicating Cortext fields.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Fields\FieldDefaults;
use Cortext\Fields\FieldOptions;
use Cortext\Fields\FieldTypeConverter;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\Fields\OptionGroups;
use Cortext\Fields\UniqueIdField;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\FieldValues\PlaceValue;
use Cortext\Formula\Compiler as FormulaCompiler;
use Cortext\Formula\FormulaError;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\MetaJson;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;

final class FieldsController {

	private const NAMESPACE = 'cortext/v1';

	private const ROLLUP_AGGREGATORS = array(
		'count',
		'show_original',
		'show_unique',
		'count_values',
		'count_unique',
		'empty',
		'not_empty',
		'percent_empty',
		'percent_not_empty',
		'checked',
		'unchecked',
		'percent_checked',
		'percent_unchecked',
		'sum',
		'avg',
		'median',
		'min',
		'max',
		'range',
		'earliest',
		'latest',
		'date_range',
	);

	private const ROLLUP_NUMERIC_AGGREGATORS = array(
		'sum',
		'avg',
		'median',
		'min',
		'max',
		'range',
	);

	private const ROLLUP_DATE_AGGREGATORS = array(
		'earliest',
		'latest',
		'date_range',
	);

	private const ROLLUP_CHECKBOX_AGGREGATORS = array(
		'checked',
		'unchecked',
		'percent_checked',
		'percent_unchecked',
	);

	/**
	 * Target field meta copied onto a rollup, keyed by the source meta key.
	 * The target's `type` is handled separately because it lands under a name
	 * that does not follow the same pattern.
	 *
	 * @var array<string,string>
	 */
	private const ROLLUP_TARGET_META_MAP = array(
		'options'               => 'rollup_target_options',
		'number_format'         => 'rollup_target_number_format',
		'date_format'           => 'rollup_target_date_format',
		'related_collection_id' => 'rollup_target_related_collection_id',
		'relation_multiple'     => 'rollup_target_relation_multiple',
	);

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
		add_filter( 'rest_pre_insert_' . Field::POST_TYPE, array( $this, 'guard_core_field_write' ), 5, 2 );
		add_filter( 'rest_dispatch_request', array( $this, 'guard_core_field_delete' ), 10, 4 );
		add_filter( 'rest_prepare_' . Field::POST_TYPE, array( $this, 'hide_unreadable_rollup_options' ), 10, 2 );
		foreach ( array( 'added_post_meta', 'updated_post_meta', 'deleted_post_meta' ) as $hook ) {
			add_action( $hook, array( $this, 'refresh_rollups_on_target_format_change' ), 10, 3 );
		}
	}

	/**
	 * Keeps rollup snapshots in step when a target field's format changes.
	 *
	 * Formats are written straight to meta by the format popover rather than
	 * through a Cortext route, so there is no handler to hang the refresh on.
	 * Only the source keys are watched, which is also what keeps the refresh's
	 * own `rollup_target_*` writes from coming back around.
	 *
	 * @param mixed  $meta_id   Meta row ID, or IDs on delete. Unused.
	 * @param int    $object_id Post the meta belongs to.
	 * @param string $meta_key  Meta key that changed.
	 */
	public function refresh_rollups_on_target_format_change( mixed $meta_id, int $object_id, string $meta_key ): void {
		if ( ! in_array( $meta_key, array( 'number_format', 'date_format' ), true ) ) {
			return;
		}
		if ( Field::POST_TYPE !== get_post_type( $object_id ) ) {
			return;
		}

		$this->refresh_rollup_snapshots_for_target( $object_id );
	}

	/**
	 * What a new property takes besides its name and type. The fields route
	 * and the `cortext/property-create` ability both read it, so they accept
	 * the same values.
	 *
	 * @return array<string,array<string,mixed>> Schemas keyed by setting.
	 */
	public static function property_settings_schema(): array {
		return array(
			'options'                  => array(
				'type'        => 'array',
				'description' => __( 'Choices of a select or multiselect, in order.', 'cortext' ),
				'items'       => array(
					'type'       => 'object',
					'properties' => array(
						'value' => array( 'type' => 'string' ),
						'label' => array( 'type' => 'string' ),
						'color' => array( 'type' => 'string' ),
						'group' => array(
							'type'        => 'string',
							'description' => __( 'Status group of the choice: todo, in_progress or done.', 'cortext' ),
						),
						'icon'  => array( 'type' => 'string' ),
					),
				),
			),
			'status_groups'            => array(
				'type'        => 'boolean',
				'description' => __( 'Makes a select a Status, whose choices sit in the To do, In progress and Done groups.', 'cortext' ),
			),
			'id_prefix'                => array(
				'type'        => 'string',
				'description' => __( 'For an ID: text shown before the number, like TASK in TASK-42.', 'cortext' ),
			),
			'person_single'            => array(
				'type'        => 'boolean',
				'description' => __( 'For a person: whether it holds only one person. Defaults to false.', 'cortext' ),
			),
			'related_collection_id'    => array(
				'type'        => 'integer',
				'description' => __( 'For a relation: ID of the collection it links to.', 'cortext' ),
			),
			'relation_multiple'        => array(
				'type'        => 'boolean',
				'default'     => true,
				'description' => __( 'For a relation: whether it can link more than one document. Defaults to true.', 'cortext' ),
			),
			'reverse_title'            => array(
				'type'        => 'string',
				'description' => __( 'For a relation: name of the property added to the related collection, pointing back.', 'cortext' ),
			),
			'reverse_multiple'         => array(
				'type'        => 'boolean',
				'default'     => true,
				'description' => __( 'For a relation: whether the property pointing back can link more than one document. Defaults to true.', 'cortext' ),
			),
			'rollup_relation_field_id' => array(
				'type'        => 'integer',
				'description' => __( 'For a rollup: ID of the relation property it reads through.', 'cortext' ),
			),
			'rollup_target_field_id'   => array(
				'type'        => array( 'integer', 'string' ),
				'description' => __( 'For a rollup: ID of the property of the related documents it calculates over, or `title` for their titles. Leave it out to count the related documents.', 'cortext' ),
			),
			'rollup_aggregator'        => array(
				'type'        => 'string',
				'enum'        => self::ROLLUP_AGGREGATORS,
				'description' => __( 'For a rollup: what it calculates over the related documents.', 'cortext' ),
			),
			'expression'               => array(
				'type'        => 'string',
				'description' => __( 'For a formula: the expression it calculates.', 'cortext' ),
			),
		);
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/collections/(?P<collection_id>\d+)/fields',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'create' ),
					'permission_callback' => array( $this, 'can_edit_collection' ),
					'args'                => array(
						'collection_id' => array(
							'type'     => 'integer',
							'required' => true,
						),
						'title'         => array(
							'type'     => 'string',
							'required' => true,
						),
						'type'          => array(
							'type'     => 'string',
							'required' => true,
							'enum'     => FieldTypeRegistry::types(),
						),
					) + self::property_settings_schema(),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/collections/(?P<collection_id>\d+)/sub-items',
			array(
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'set_sub_items' ),
					'permission_callback' => array( $this, 'can_edit_collection' ),
					'args'                => array(
						'collection_id' => array(
							'type'     => 'integer',
							'required' => true,
						),
						'enabled'       => array(
							'type'     => 'boolean',
							'required' => true,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/collections/(?P<collection_id>\d+)/fields/(?P<field_id>\d+)/duplicate',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'duplicate' ),
					'permission_callback' => array( $this, 'can_edit_collection' ),
					'args'                => array(
						'collection_id' => array(
							'type'     => 'integer',
							'required' => true,
						),
						'field_id'      => array(
							'type'     => 'integer',
							'required' => true,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/fields/(?P<field_id>\d+)/formula',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'update_formula' ),
					'permission_callback' => array( $this, 'can_edit_field' ),
					'args'                => array(
						'field_id'   => array(
							'type'     => 'integer',
							'required' => true,
						),
						'expression' => array(
							'type'     => 'string',
							'required' => true,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/fields/(?P<field_id>\d+)/rollup',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'update_rollup' ),
					'permission_callback' => array( $this, 'can_edit_field' ),
					'args'                => array(
						'field_id'                 => array(
							'type'     => 'integer',
							'required' => true,
						),
						'rollup_relation_field_id' => array(
							'type'     => 'integer',
							'required' => true,
						),
						'rollup_target_field_id'   => array(
							// A field id, or `title` for the related documents' titles.
							'type'     => array( 'integer', 'string' ),
							'required' => false,
						),
						'rollup_aggregator'        => array(
							'type'     => 'string',
							'required' => true,
							'enum'     => self::ROLLUP_AGGREGATORS,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/fields/(?P<field_id>\d+)/options',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'update_options' ),
					'permission_callback' => array( $this, 'can_edit_field' ),
					'args'                => array(
						'field_id'   => array(
							'type'     => 'integer',
							'required' => true,
						),
						'options'    => array(
							'type'     => 'array',
							'required' => true,
							'items'    => array(
								'type'       => 'object',
								'properties' => array(
									'value' => array( 'type' => 'string' ),
									'label' => array( 'type' => 'string' ),
									'color' => array( 'type' => 'string' ),
									'group' => array( 'type' => 'string' ),
									'icon'  => array( 'type' => 'string' ),
								),
							),
						),
						'migrations' => array(
							'type'     => 'array',
							'required' => false,
							'items'    => array(
								'type'       => 'object',
								'properties' => array(
									'from'   => array( 'type' => 'string' ),
									'action' => array(
										'type' => 'string',
										'enum' => array( 'clear', 'replace' ),
									),
									'to'     => array( 'type' => 'string' ),
								),
							),
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/fields/(?P<field_id>\d+)/convert',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'convert' ),
					'permission_callback' => array( $this, 'can_edit_field' ),
					'args'                => array(
						'field_id'      => array(
							'type'     => 'integer',
							'required' => true,
						),
						'type'          => array(
							'type'     => 'string',
							'required' => true,
							'enum'     => FieldTypeRegistry::types(),
						),
						'status_groups' => array(
							'type'     => 'boolean',
							'required' => false,
							'default'  => false,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/fields/(?P<field_id>\d+)/options/(?P<value>[^/]+)/usage',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'option_usage' ),
					'permission_callback' => array( $this, 'can_edit_field' ),
					'args'                => array(
						'field_id' => array(
							'type'     => 'integer',
							'required' => true,
						),
						'value'    => array(
							'type'     => 'string',
							'required' => true,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/fields/(?P<field_id>\d+)/dependents',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'dependents' ),
					'permission_callback' => array( $this, 'can_edit_field' ),
					'args'                => array(
						'field_id' => array(
							'type'     => 'integer',
							'required' => true,
						),
					),
				),
			)
		);
	}

	public function can_edit_collection( WP_REST_Request $request ): bool|WP_Error {
		$collection_id = (int) $request->get_param( 'collection_id' );
		$collection    = get_post( $collection_id );
		// `create` accepts a `crtxt_document` that does not yet carry
		// `cortext_fields`: the first field is what promotes it to a
		// collection. Strict "is_collection" checks belong inside handlers that
		// need an already-built schema (e.g. `duplicate`, relation targets).
		if ( ! $collection instanceof WP_Post || Document::POST_TYPE !== $collection->post_type ) {
			return new WP_Error(
				'cortext_collection_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		if ( ! current_user_can( 'edit_post', $collection_id ) ) {
			return false;
		}

		return $this->read_only_collection_error( $collection_id ) ?? true;
	}

	public function can_edit_field( WP_REST_Request $request ): bool|WP_Error {
		$field_id = (int) $request->get_param( 'field_id' );
		$field    = get_post( $field_id );
		if ( ! $field instanceof WP_Post || Field::POST_TYPE !== $field->post_type ) {
			return new WP_Error(
				'cortext_field_not_found',
				__( 'Field not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		if ( ! current_user_can( 'edit_post', $field_id ) ) {
			return false;
		}

		if ( ! in_array( $request->get_method(), array( 'GET', 'HEAD' ), true ) ) {
			$read_only_error = $this->read_only_collection_error_for_fields( array( $field_id ) );
			if ( $read_only_error instanceof WP_Error ) {
				return $read_only_error;
			}
		}

		return true;
	}

	/**
	 * Blocks core REST updates to fields in read-only collections.
	 *
	 * @param mixed           $prepared_post Prepared field post.
	 * @param WP_REST_Request $request       Incoming core REST request.
	 * @return mixed|WP_Error
	 */
	public function guard_core_field_write( $prepared_post, WP_REST_Request $request ) {
		if ( is_wp_error( $prepared_post ) ) {
			return $prepared_post;
		}

		$field_id = (int) $request->get_param( 'id' );
		$field    = $field_id > 0 ? get_post( $field_id ) : null;
		if ( ! $field instanceof WP_Post || Field::POST_TYPE !== $field->post_type ) {
			return $prepared_post;
		}

		return $this->read_only_collection_error_for_fields( array( $field_id ) ) ?? $prepared_post;
	}

	/**
	 * A rollup keeps a copy of its target's options. They follow the related
	 * collection's access, like the rollup's values.
	 *
	 * @param WP_REST_Response $response Prepared field.
	 * @param WP_Post          $field    Field post.
	 */
	public function hide_unreadable_rollup_options( $response, WP_Post $field ) {
		$data = $response instanceof WP_REST_Response ? $response->get_data() : array();
		if ( ! empty( $data['meta']['rollup_target_options'] ) && Relations::reads_hidden_collection( $field->ID ) ) {
			$data['meta']['rollup_target_options'] = '';
			$response->set_data( $data );
		}
		return $response;
	}

	/**
	 * Blocks core REST deletes that would change a read-only collection's schema,
	 * including reverse fields and dependent fields.
	 *
	 * @param mixed           $dispatch_result Result supplied by an earlier filter.
	 * @param WP_REST_Request $request         Incoming REST request.
	 * @param string          $route           Matched route pattern.
	 * @param array           $handler         Matched route handler.
	 * @return mixed|WP_Error
	 */
	public function guard_core_field_delete( $dispatch_result, WP_REST_Request $request, string $route, array $handler ) {
		unset( $route );

		$callback = $handler['callback'] ?? null;
		if (
			null !== $dispatch_result
			|| 'DELETE' !== $request->get_method()
			|| ! is_array( $callback )
			|| ! isset( $callback[0], $callback[1] )
			|| ! $callback[0] instanceof \WP_REST_Posts_Controller
			|| 'delete_item' !== $callback[1]
		) {
			return $dispatch_result;
		}

		$field_id = (int) $request->get_param( 'id' );
		$field    = get_post( $field_id );
		if ( ! $field instanceof WP_Post || Field::POST_TYPE !== $field->post_type ) {
			return $dispatch_result;
		}

		$affected_field_ids = rest_sanitize_boolean( $request->get_param( 'force' ) )
			? ( new Field() )->deletion_cascade_ids( $field_id )
			: array( $field_id );

		return $this->read_only_collection_error_for_fields( $affected_field_ids )
			?? $dispatch_result;
	}

	public function create( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$collection_id = (int) $request->get_param( 'collection_id' );

		// Loose check: adding the first field is what promotes a page to a
		// collection, so a page that can become one is enough.
		$collection_or_error = $this->require_collection_document( $collection_id );
		if ( is_wp_error( $collection_or_error ) ) {
			return $collection_or_error;
		}
		$conversion_error = Document::collection_conversion_error( $collection_id );
		if ( $conversion_error instanceof WP_Error ) {
			return $conversion_error;
		}

		$title = trim( sanitize_text_field( (string) $request->get_param( 'title' ) ) );
		if ( '' === $title ) {
			return new WP_Error(
				'cortext_field_title_required',
				__( 'Property name is required.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$type    = (string) $request->get_param( 'type' );
		$options = $request->get_param( 'options' );

		if ( 'relation' === $type ) {
			return $this->create_relation( $request, $collection_id, $title );
		}

		if ( 'rollup' === $type ) {
			return $this->create_rollup( $request, $collection_id, $title );
		}

		if ( 'formula' === $type ) {
			return $this->create_formula( $request, $collection_id, $title );
		}

		$meta      = array( 'type' => $type );
		$is_status = 'select' === $type && true === $request->get_param( 'status_groups' );
		if ( $is_status ) {
			$meta[ OptionGroups::META_KEY ] = '1';
		}
		if ( $this->type_supports_options( $type ) && is_array( $options ) ) {
			$options = OptionGroups::assign( FieldOptions::normalize( $options ), $is_status );

			$meta['options'] = MetaJson::encode( $options );
			if ( $is_status && count( $options ) > 0 ) {
				$meta[ FieldDefaults::META_KEY ] = OptionGroups::default_meta( $options );
			}
		}
		if ( UniqueIdField::TYPE === $type ) {
			$meta[ UniqueIdField::PREFIX_META ] = UniqueIdField::sanitize_prefix( $request->get_param( 'id_prefix' ) );
			$meta[ UniqueIdField::LAST_META ]   = '0';
		}
		if ( 'person' === $type && true === $request->get_param( 'person_single' ) ) {
			$meta[ Field::PERSON_SINGLE_META ] = '1';
		}

		$response = $this->insert_and_attach( $collection_id, $title, $meta );
		if ( ! is_wp_error( $response ) && UniqueIdField::TYPE === $type ) {
			UniqueIdField::number_existing_rows( $collection_id, (int) $response->get_data()['id'] );
		}
		return $response;
	}

	public function update_formula( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$field_id = (int) $request->get_param( 'field_id' );
		$field    = get_post( $field_id );
		if ( ! $field instanceof WP_Post || Field::POST_TYPE !== $field->post_type ) {
			return new WP_Error(
				'cortext_field_not_found',
				__( 'Field not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( 'formula' !== (string) get_post_meta( $field_id, 'type', true ) ) {
			return new WP_Error(
				'cortext_field_type_unsupported',
				__( 'This property isn\'t a formula.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$collection_id = $this->collection_id_for_field( $field_id );
		if ( $collection_id < 1 ) {
			return new WP_Error(
				'cortext_field_collection_missing',
				__( 'Couldn\'t find this property\'s collection.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$expression = $this->sanitize_formula_expression( $request->get_param( 'expression' ) );
		if ( '' === trim( $expression ) ) {
			return $this->formula_expression_required_error();
		}
		$compiled = $this->compile_formula_or_error( $expression, $collection_id, $field_id, FormulaCompiler::stored_refs( $field_id ) );
		if ( is_wp_error( $compiled ) ) {
			return $compiled;
		}

		if ( self::formula_reads_hidden_collection( $compiled ) ) {
			return self::hidden_collection_error();
		}

		$dependent_compiled = $this->compile_dependent_formulas_or_error( $collection_id, $field_id, $compiled );
		if ( is_wp_error( $dependent_compiled ) ) {
			return $dependent_compiled;
		}

		FormulaCompiler::persist( $field_id, $expression, $compiled );
		foreach ( $dependent_compiled as $dependent_field_id => $dependent ) {
			FormulaCompiler::persist( (int) $dependent_field_id, $dependent['expression'], $dependent['compiled'] );
		}
		FormulaMaterializer::recompute_collection( $collection_id );

		return new WP_REST_Response(
			array(
				'id'                  => $field_id,
				'expression'          => $expression,
				'formula_result_type' => $compiled['result_type'],
			),
			200
		);
	}

	public function duplicate( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$collection_id = (int) $request->get_param( 'collection_id' );
		$field_id      = (int) $request->get_param( 'field_id' );

		$collection_or_error = $this->require_collection( $collection_id );
		if ( is_wp_error( $collection_or_error ) ) {
			return $collection_or_error;
		}

		$source = get_post( $field_id );
		if ( ! $source instanceof WP_Post || Field::POST_TYPE !== $source->post_type ) {
			return new WP_Error(
				'cortext_field_not_found',
				__( 'Field not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$existing_ids = Document::collection_field_ids( $collection_id );
		if ( ! in_array( $field_id, $existing_ids, true ) ) {
			return new WP_Error(
				'cortext_field_not_in_collection',
				__( 'This property doesn\'t belong to this collection.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		/* translators: %s: source property title */
		$copy_title  = trim( sprintf( __( 'Copy of %s', 'cortext' ), $source->post_title ) );
		$source_type = (string) get_post_meta( $field_id, 'type', true );

		if ( 'relation' === $source_type ) {
			$reverse_id    = (int) get_post_meta( $field_id, 'relation_reverse_field_id', true );
			$reverse       = $reverse_id > 0 ? get_post( $reverse_id ) : null;
			$reverse_title = '';
			if ( $reverse instanceof WP_Post ) {
				/* translators: %s: reverse property title */
				$reverse_title = trim( sprintf( __( 'Copy of %s', 'cortext' ), $reverse->post_title ) );
			}

			$copy_request = new WP_REST_Request( 'POST', $request->get_route() );
			$copy_request->set_param( 'related_collection_id', (int) get_post_meta( $field_id, 'related_collection_id', true ) );
			$copy_request->set_param( 'relation_multiple', Relations::relation_is_multiple( $field_id ) );
			$copy_request->set_param( 'reverse_multiple', $reverse_id > 0 ? Relations::relation_is_multiple( $reverse_id ) : true );
			$copy_request->set_param( 'reverse_title', $reverse_title );
			$copy_request->set_param( 'description', (string) get_post_meta( $field_id, 'description', true ) );
			if ( $reverse_id > 0 ) {
				$copy_request->set_param( 'reverse_description', (string) get_post_meta( $reverse_id, 'description', true ) );
			}
			return $this->create_relation( $copy_request, $collection_id, $copy_title, (string) $field_id );
		}

		$meta = array();
		foreach (
			array(
				'type',
				'description',
				FieldDefaults::META_KEY,
				'options',
				OptionGroups::META_KEY,
				'number_format',
				'date_format',
				'expression',
				'formula_result_type',
				'formula_ast',
				'formula_dep_field_ids',
				'formula_resolved_refs',
				'formula_is_volatile',
				'related_collection_id',
				'relation_multiple',
				'rollup_relation_field_id',
				'rollup_target_field_id',
				'rollup_aggregator',
				'rollup_target_type',
				'rollup_target_options',
				'rollup_target_number_format',
				'rollup_target_date_format',
				'rollup_target_related_collection_id',
				'rollup_target_relation_multiple',
				'rollup_invalid',
				UniqueIdField::PREFIX_META,
				Field::PERSON_SINGLE_META,
				Field::URL_FULL_ADDRESS_META,
			) as $key
		) {
			$value = get_post_meta( $field_id, $key, true );
			if ( '' !== $value && null !== $value ) {
				$meta[ $key ] = (string) $value;
			}
		}

		$response = $this->insert_and_attach( $collection_id, $copy_title, $meta, (string) $field_id );
		if ( ! is_wp_error( $response ) && 'formula' === $source_type ) {
			FormulaMaterializer::recompute_collection( $collection_id );
		}
		if ( ! is_wp_error( $response ) && UniqueIdField::TYPE === $source_type ) {
			UniqueIdField::number_existing_rows( $collection_id, (int) $response->get_data()['id'] );
		}
		return $response;
	}

	/**
	 * A rollup's target as a request sends it: a field id, or the titles.
	 *
	 * @param mixed $raw Request value.
	 */
	private static function rollup_target_param( mixed $raw ): int|string {
		return Field::ROLLUP_TITLE_TARGET === $raw ? Field::ROLLUP_TITLE_TARGET : (int) $raw;
	}

	/**
	 * A rollup's settings and the snapshot of what it reads, as stored.
	 *
	 * @param int $field_id Rollup field post ID.
	 * @return array<string,string|null> Values keyed by meta key, null when unset.
	 */
	private static function rollup_meta( int $field_id ): array {
		$meta = array();
		foreach ( array_merge( array( 'rollup_relation_field_id', 'rollup_target_field_id', 'rollup_aggregator', 'rollup_invalid', 'rollup_target_type' ), array_values( self::ROLLUP_TARGET_META_MAP ) ) as $key ) {
			$meta[ $key ] = metadata_exists( 'post', $field_id, $key ) ? (string) get_post_meta( $field_id, $key, true ) : null;
		}
		return $meta;
	}

	/**
	 * Reconfigures an existing rollup: which relation it follows, which field
	 * of the related collection it reads, and how it aggregates. Runs the same
	 * checks as creating one, then rebuilds the rollup's copy of its target
	 * and clears any flag left by an earlier change to that target. Formulas
	 * that read it are compiled again, and a change one of them can't follow
	 * is turned down.
	 *
	 * @param WP_REST_Request $request Request carrying the rollup settings.
	 */
	public function update_rollup( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$field_id = (int) $request->get_param( 'field_id' );
		if ( 'rollup' !== (string) get_post_meta( $field_id, 'type', true ) ) {
			return new WP_Error(
				'cortext_field_not_rollup',
				__( 'This property isn\'t a rollup.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$relation_field_id = (int) $request->get_param( 'rollup_relation_field_id' );
		$target_field_id   = self::rollup_target_param( $request->get_param( 'rollup_target_field_id' ) );
		$aggregator        = (string) $request->get_param( 'rollup_aggregator' );
		$collection_id     = $this->collection_id_for_field( $field_id );

		$validation = $this->validate_rollup_config(
			$collection_id,
			$relation_field_id,
			$target_field_id,
			$aggregator
		);
		if ( is_wp_error( $validation ) ) {
			return $validation;
		}

		if ( Relations::targets_hidden_collection( $relation_field_id ) ) {
			return self::hidden_collection_error();
		}

		$previous = self::rollup_meta( $field_id );
		update_post_meta( $field_id, 'rollup_relation_field_id', (string) $relation_field_id );
		update_post_meta( $field_id, 'rollup_aggregator', $aggregator );
		if ( Field::ROLLUP_TITLE_TARGET === $target_field_id ) {
			delete_post_meta( $field_id, 'rollup_target_field_id' );
			$this->write_rollup_target_snapshot( $field_id, array( 'rollup_target_type' => Field::ROLLUP_TITLE_TARGET ) );
		} elseif ( $target_field_id > 0 ) {
			update_post_meta( $field_id, 'rollup_target_field_id', (string) $target_field_id );
			$this->write_rollup_target_snapshot( $field_id, $this->rollup_target_meta( $target_field_id ) );
		} else {
			delete_post_meta( $field_id, 'rollup_target_field_id' );
			$this->write_rollup_target_snapshot( $field_id, array() );
		}
		delete_post_meta( $field_id, 'rollup_invalid' );

		// Formulas that read the rollup take the type it gives now, or keep
		// it from changing into something they can't read.
		$dependent_compiled = $this->compile_dependent_formulas_or_error( $collection_id, $field_id, array() );
		if ( is_wp_error( $dependent_compiled ) ) {
			foreach ( $previous as $key => $value ) {
				if ( null === $value ) {
					delete_post_meta( $field_id, $key );
				} else {
					update_post_meta( $field_id, $key, wp_slash( $value ) );
				}
			}
			return $dependent_compiled;
		}
		foreach ( $dependent_compiled as $dependent_field_id => $dependent ) {
			FormulaCompiler::persist( (int) $dependent_field_id, $dependent['expression'], $dependent['compiled'] );
		}
		if ( array() !== $dependent_compiled ) {
			FormulaMaterializer::recompute_collection( $collection_id );
		}

		return new WP_REST_Response(
			array(
				'id'                       => $field_id,
				'rollup_relation_field_id' => $relation_field_id,
				'rollup_target_field_id'   => $target_field_id,
				'rollup_aggregator'        => $aggregator,
			),
			200
		);
	}

	public function update_options( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$field_id = (int) $request->get_param( 'field_id' );
		$field    = get_post( $field_id );
		if ( ! $field instanceof WP_Post || Field::POST_TYPE !== $field->post_type ) {
			return new WP_Error(
				'cortext_field_not_found',
				__( 'Field not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$type = (string) get_post_meta( $field_id, 'type', true );
		if ( ! $this->type_supports_options( $type ) ) {
			return new WP_Error(
				'cortext_field_type_unsupported',
				__( 'This property type doesn\'t support options.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$options = $request->get_param( 'options' );
		if ( ! is_array( $options ) ) {
			$options = array();
		}
		$normalized = OptionGroups::assign(
			FieldOptions::normalize( $options ),
			OptionGroups::is_status( $field_id )
		);

		$migrations = $request->get_param( 'migrations' );
		$migrated   = array();
		if ( is_array( $migrations ) ) {
			$valid_values = array_column( $normalized, 'value' );
			foreach ( $migrations as $migration ) {
				$from   = isset( $migration['from'] ) ? (string) $migration['from'] : '';
				$action = isset( $migration['action'] ) ? (string) $migration['action'] : '';
				$to     = isset( $migration['to'] ) ? (string) $migration['to'] : '';
				if ( '' === $from || ! in_array( $action, array( 'clear', 'replace' ), true ) ) {
					continue;
				}
				if ( 'replace' === $action && ! in_array( $to, $valid_values, true ) ) {
					return new WP_Error(
						'cortext_invalid_replacement',
						__( 'Replacement option does not exist in the new option list.', 'cortext' ),
						array( 'status' => 400 )
					);
				}
				$count             = $this->migrate_rows( $field_id, $type, $from, $action, $to );
				$migrated[ $from ] = $count;
			}
		}

		update_post_meta( $field_id, 'options', wp_slash( MetaJson::encode( $normalized ) ) );
		$this->reconcile_option_default( $field_id, $type, $normalized, is_array( $migrations ) ? $migrations : array() );
		$this->refresh_rollup_snapshots_for_target( $field_id );

		return new WP_REST_Response(
			array(
				'id'       => $field_id,
				'options'  => $normalized,
				'migrated' => (object) $migrated,
			),
			200
		);
	}

	public function option_usage( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$field_id = (int) $request->get_param( 'field_id' );
		$value    = (string) $request->get_param( 'value' );

		$field = get_post( $field_id );
		if ( ! $field instanceof WP_Post || Field::POST_TYPE !== $field->post_type ) {
			return new WP_Error(
				'cortext_field_not_found',
				__( 'Field not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return new WP_REST_Response(
			array(
				'value' => $value,
				'count' => $this->count_rows_with_value( $field_id, $value ),
			),
			200
		);
	}

	/**
	 * Lists the other fields that deleting a field deletes too. One in a
	 * collection the current user can't read only gives its type.
	 *
	 * @param WP_REST_Request $request Request carrying `field_id`.
	 */
	public function dependents( WP_REST_Request $request ): WP_REST_Response {
		$field_id   = (int) $request->get_param( 'field_id' );
		$dependents = array();

		foreach ( ( new Field() )->deletion_cascade_ids( $field_id ) as $dependent_id ) {
			if ( $dependent_id === $field_id ) {
				continue;
			}
			$collection_id = $this->collection_id_for_field( $dependent_id );
			$dependent     = array( 'type' => (string) get_post_meta( $dependent_id, 'type', true ) );
			if ( Relations::can_read_collection( $collection_id ) ) {
				$dependent += array(
					'id'         => $dependent_id,
					'title'      => get_post_field( 'post_title', $dependent_id, 'raw' ),
					'collection' => array(
						'id'    => $collection_id,
						'title' => get_post_field( 'post_title', $collection_id, 'raw' ),
					),
				);
			}
			$dependents[] = $dependent;
		}

		return new WP_REST_Response( $dependents, 200 );
	}

	/**
	 * Changes a field's type without touching row meta, and indexes its values
	 * again so filters and sorts read them as the new type. Text-like values can
	 * add options when moving to select or multiselect, and date fields keep
	 * their old display format when moving to text. Coordinates, addresses, page
	 * titles, groups and icons stay stored, so changing the type back brings
	 * them back. With `status_groups` a
	 * select target becomes a Status, new options in To-do; any other
	 * target leaves a Status a plain property. Between select and Status only
	 * the groups change.
	 *
	 * @param WP_REST_Request $request Request carrying `field_id`, target `type` and `status_groups`.
	 */
	public function convert( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$field_id    = (int) $request->get_param( 'field_id' );
		$target_type = (string) $request->get_param( 'type' );

		$source_type = (string) get_post_meta( $field_id, 'type', true );
		if ( '' === $source_type ) {
			return new WP_Error(
				'cortext_field_type_missing',
				__( 'Couldn\'t tell what type this property is.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$to_status   = 'select' === $target_type && true === $request->get_param( 'status_groups' );
		$from_status = OptionGroups::is_status( $field_id );

		// A select becomes a Status, or a Status a plain select, without
		// changing its type: rows, options and default all stay.
		if ( 'select' === $source_type && 'select' === $target_type && $to_status !== $from_status ) {
			$this->set_status_groups( $field_id, $to_status );
			$this->refresh_rollup_snapshots_for_target( $field_id );
			return new WP_REST_Response(
				array(
					'id'          => $field_id,
					'type'        => $target_type,
					'from'        => $source_type,
					'new_options' => array(),
					'options'     => $this->existing_options( $field_id ),
				),
				200
			);
		}

		if ( ! FieldTypeConverter::supports( $source_type, $target_type ) ) {
			return new WP_Error(
				'cortext_field_conversion_unsupported',
				__( 'This type change isn\'t supported.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$new_options = array();
		if ( FieldTypeConverter::extends_options( $source_type, $target_type ) ) {
			$tokens_or_error = $this->collect_option_tokens( $field_id, $target_type );
			if ( is_wp_error( $tokens_or_error ) ) {
				return $tokens_or_error;
			}
			$new_options = $tokens_or_error;
			if ( count( $new_options ) > 0 ) {
				$existing      = $this->existing_options( $field_id );
				$existing_vals = array_column( $existing, 'value' );
				$additions     = array();
				foreach ( $new_options as $value ) {
					if ( in_array( $value, $existing_vals, true ) ) {
						continue;
					}
					$additions[] = array(
						'value' => $value,
						'label' => $value,
					);
				}
				if ( count( $additions ) > 0 ) {
					$merged = array_merge( $existing, $additions );
					update_post_meta( $field_id, 'options', wp_slash( MetaJson::encode( $merged ) ) );
				}
			}
		}

		if ( in_array( $source_type, array( 'date', 'datetime' ), true ) && 'text' === $target_type ) {
			$prior_format = (string) get_post_meta( $field_id, 'date_format', true );
			update_post_meta(
				$field_id,
				'prior_date_format',
				'' !== $prior_format ? $prior_format : $source_type
			);
		}

		if ( $from_status || $to_status ) {
			$this->set_status_groups( $field_id, $to_status );
		}

		delete_post_meta( $field_id, FieldDefaults::META_KEY );
		update_post_meta( $field_id, 'type', $target_type );
		if ( PlaceValue::TYPE === $source_type ) {
			update_post_meta( $field_id, PlaceValue::KEPT_META, '1' );
		} elseif ( PlaceValue::TYPE === $target_type ) {
			delete_post_meta( $field_id, PlaceValue::KEPT_META );
		}
		( new FieldValueIndex() )->reindex_field( $field_id );
		$this->refresh_rollup_snapshots_for_target( $field_id );

		$response = array(
			'id'          => $field_id,
			'type'        => $target_type,
			'from'        => $source_type,
			'new_options' => $new_options,
		);
		// Hosts that keep a copy of the options swap it for the stored list.
		if ( $this->type_supports_options( $target_type ) ) {
			$response['options'] = $this->existing_options( $field_id );
		}

		return new WP_REST_Response( $response, 200 );
	}

	/**
	 * Turns a field into a Status, or back into a plain property without
	 * groups or icons. A field that was a Status before gets its groups and
	 * icons back; any other option starts in To-do.
	 *
	 * @param int  $field_id  Field post ID.
	 * @param bool $is_status Whether the field becomes a Status.
	 */
	private function set_status_groups( int $field_id, bool $is_status ): void {
		$options = $this->existing_options( $field_id );
		if ( $is_status ) {
			$prior = json_decode( (string) get_post_meta( $field_id, OptionGroups::PRIOR_META_KEY, true ), true );
			foreach ( $options as $index => $option ) {
				$options[ $index ] += $prior[ $option['value'] ] ?? array();
			}
			update_post_meta( $field_id, OptionGroups::META_KEY, '1' );
			delete_post_meta( $field_id, OptionGroups::PRIOR_META_KEY );
		} else {
			$prior = array();
			foreach ( $options as $option ) {
				$prior[ $option['value'] ] = array_intersect_key( $option, array_flip( array( 'group', 'icon' ) ) );
			}
			update_post_meta( $field_id, OptionGroups::PRIOR_META_KEY, wp_slash( MetaJson::encode( $prior ) ) );
			delete_post_meta( $field_id, OptionGroups::META_KEY );
		}
		update_post_meta(
			$field_id,
			'options',
			wp_slash( MetaJson::encode( OptionGroups::assign( $options, $is_status ) ) )
		);
	}

	/**
	 * Collects option tokens from existing rows for text-like → select or
	 * multiselect conversions. Other type changes skip the row scan.
	 *
	 * @param int        $field_id         Field post ID being converted.
	 * @param string     $target_type      Target field type (`select` or `multiselect`).
	 * @param int[]|null $row_ids_override Optional row IDs for tests.
	 * @return string[]|WP_Error
	 */
	private function collect_option_tokens( int $field_id, string $target_type, ?array $row_ids_override = null ): array|WP_Error {
		if ( null === $row_ids_override ) {
			$trait_term_id = $this->trait_term_id_for_field( $field_id );
			if ( $trait_term_id < 1 ) {
				return new WP_Error(
					'cortext_field_collection_missing',
					__( 'Couldn\'t find this property\'s collection.', 'cortext' ),
					array( 'status' => 400 )
				);
			}
			$row_ids = get_posts(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => array( 'draft', 'pending', 'private', 'publish', 'future', 'inherit', Documents::STATUS_ARCHIVED ),
					'posts_per_page' => -1,
					'fields'         => 'ids',
					'tax_query'      => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
						array(
							'taxonomy' => TraitTaxonomy::TAXONOMY,
							'field'    => 'term_id',
							'terms'    => array( $trait_term_id ),
						),
					),
				)
			);
		} else {
			$row_ids = $row_ids_override;
		}

		$meta_key = Relations::meta_key( $field_id );
		// Keep the first occurrence of each token without repeatedly scanning
		// the growing list.
		$seen = array();
		update_meta_cache( 'post', $row_ids );
		foreach ( $row_ids as $row_id ) {
			$stored = get_post_meta( (int) $row_id, $meta_key, true );
			if ( null === $stored || '' === $stored ) {
				continue;
			}
			// A select holds one value, so "Madrid, Spain" is one option. Only a
			// multi-select can hold the parts of a list.
			$row_tokens = 'select' === $target_type
				? array_filter( array( trim( (string) $stored ) ), 'strlen' )
				: FieldTypeConverter::split_tokens( (string) $stored );
			foreach ( $row_tokens as $token ) {
				if ( ! isset( $seen[ $token ] ) ) {
					$seen[ $token ] = true;
				}
			}
		}
		// PHP turns a key like `15` into a number, and options are texts.
		return array_map( 'strval', array_keys( $seen ) );
	}

	/**
	 * Resolves the mirror term id for the trait that owns the given field,
	 * or 0 when the field is not attached to any trait.
	 *
	 * @param int $field_id Field post id.
	 */
	private function trait_term_id_for_field( int $field_id ): int {
		$collection_id = $this->collection_id_for_field( $field_id );
		if ( $collection_id < 1 ) {
			return 0;
		}
		return Relations::trait_term_id_for_collection( $collection_id );
	}

	/**
	 * Returns the collection a field belongs to. Fields created by Cortext
	 * record it in `post_parent`. A field created without one (through core
	 * REST, for example) is found through the collection that lists it.
	 *
	 * @param int $field_id Field post ID.
	 */
	private function collection_id_for_field( int $field_id ): int {
		$parent_id = (int) get_post_field( 'post_parent', $field_id );
		if ( $parent_id > 0 ) {
			return $parent_id;
		}

		$field_id_str = (string) $field_id;

		// A collection's revisions carry copies of its `cortext_fields`, so the
		// lookup is limited to documents.
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Looks up a field's collection and returns at most one row.
		$collection_id = (int) $wpdb->get_var(
			$wpdb->prepare(
				"SELECT meta.post_id FROM {$wpdb->postmeta} AS meta
				INNER JOIN {$wpdb->posts} AS posts ON posts.ID = meta.post_id
				WHERE meta.meta_key = %s AND meta.meta_value = %s AND posts.post_type = %s
				LIMIT 1",
				'cortext_fields',
				$field_id_str,
				Document::POST_TYPE
			)
		);
		if ( $collection_id > 0 ) {
			return $collection_id;
		}

		if ( self::is_wordbless_active() ) {
			foreach ( \WorDBless\PostMeta::init()->meta as $post_id => $rows ) {
				if ( Document::POST_TYPE !== get_post_type( (int) $post_id ) ) {
					continue;
				}
				foreach ( $rows as $row ) {
					if (
							isset( $row['meta_key'], $row['meta_value'] ) &&
							'cortext_fields' === $row['meta_key'] &&
							(string) maybe_unserialize( $row['meta_value'] ) === $field_id_str
						) {
						return (int) $post_id;
					}
				}
			}
		}

		return 0;
	}

	private static function is_wordbless_active(): bool {
		return class_exists( '\WorDBless\PostMeta' );
	}

	/**
	 * Returns an error when a request would change the schema of an archived,
	 * trashed or frozen collection.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	private function read_only_collection_error( int $collection_id ): ?WP_Error {
		if ( $collection_id < 1 ) {
			return null;
		}

		$collection = get_post( $collection_id );
		if ( ! $collection instanceof WP_Post || Document::POST_TYPE !== $collection->post_type ) {
			return null;
		}

		$is_archived = Documents::STATUS_ARCHIVED === $collection->post_status
			|| (
				Documents::STATUS_TRASH === $collection->post_status
				&& Documents::STATUS_ARCHIVED === (string) get_post_meta( $collection_id, '_wp_trash_meta_status', true )
			);
		if ( $is_archived ) {
			return new WP_Error(
				'cortext_collection_archived',
				__( 'Unarchive this collection before changing its properties.', 'cortext' ),
				array(
					'status'        => 409,
					'collection_id' => $collection_id,
				)
			);
		}

		if ( Documents::STATUS_TRASH === $collection->post_status ) {
			return new WP_Error(
				'cortext_collection_in_trash',
				__( 'Restore this collection from Trash before changing its properties.', 'cortext' ),
				array(
					'status'        => 409,
					'collection_id' => $collection_id,
				)
			);
		}

		if ( DocumentFreeze::is_frozen( $collection_id ) ) {
			return new WP_Error(
				'cortext_collection_frozen',
				__( 'Unlock this collection before changing its properties.', 'cortext' ),
				array(
					'status'        => 409,
					'collection_id' => $collection_id,
				)
			);
		}

		return null;
	}

	/**
	 * Checks whether any field's collection is read-only.
	 *
	 * @param int[] $field_ids Field post IDs.
	 */
	private function read_only_collection_error_for_fields( array $field_ids ): ?WP_Error {
		foreach ( array_unique( array_map( 'intval', $field_ids ) ) as $field_id ) {
			$error = $this->read_only_collection_error( $this->collection_id_for_field( $field_id ) );
			if ( $error instanceof WP_Error ) {
				return $error;
			}
		}

		return null;
	}

	/**
	 * Reads the field's current options.
	 *
	 * @param int $field_id Field post ID whose options should be read.
	 * @return array<int,array{value:string,label:string,color?:string}>
	 */
	private function existing_options( int $field_id ): array {
		$raw = (string) get_post_meta( $field_id, 'options', true );
		if ( '' === $raw ) {
			return array();
		}
		$decoded = json_decode( $raw, true );
		if ( ! is_array( $decoded ) ) {
			return array();
		}
		return FieldOptions::normalize( $decoded );
	}

	/**
	 * Keeps select defaults aligned with option edits.
	 *
	 * @param int                             $field_id   Field post ID.
	 * @param string                          $type       Field type.
	 * @param array<int,array<string,string>> $options    Normalized option list.
	 * @param array<int,array<string,string>> $migrations Option value migrations.
	 */
	private function reconcile_option_default( int $field_id, string $type, array $options, array $migrations ): void {
		if ( ! in_array( $type, array( 'select', 'multiselect' ), true ) ) {
			return;
		}

		$config = FieldDefaults::normalize(
			get_post_meta( $field_id, FieldDefaults::META_KEY, true ),
			$type,
			null
		);
		if ( null === $config || 'value' !== $config['mode'] ) {
			return;
		}

		$valid_values = array_column( $options, 'value' );
		$values       = 'multiselect' === $type
			? (array) $config['value']
			: array( (string) $config['value'] );

		foreach ( $migrations as $migration ) {
			$from   = isset( $migration['from'] ) ? (string) $migration['from'] : '';
			$action = isset( $migration['action'] ) ? (string) $migration['action'] : '';
			$to     = isset( $migration['to'] ) ? (string) $migration['to'] : '';
			if ( '' === $from || ! in_array( $action, array( 'clear', 'replace' ), true ) ) {
				continue;
			}
			$next = array();
			foreach ( $values as $value ) {
				if ( $value !== $from ) {
					$next[] = $value;
					continue;
				}
				if ( 'replace' === $action ) {
					$next[] = $to;
				}
			}
			$values = array_values( array_unique( $next ) );
		}

		$values = array_values(
			array_filter(
				$values,
				static fn( string $value ): bool => in_array( $value, $valid_values, true )
			)
		);

		if ( count( $values ) === 0 ) {
			delete_post_meta( $field_id, FieldDefaults::META_KEY );
			return;
		}

		$next_config = array(
			'mode'  => 'value',
			'value' => 'multiselect' === $type ? $values : $values[0],
		);
		update_post_meta( $field_id, FieldDefaults::META_KEY, wp_slash( FieldDefaults::encode( $next_config ) ) );
	}

	/**
	 * Applies the migration to every Cortext document that carries the old
	 * value in `field-<id>` postmeta. That key only exists on collection rows.
	 *
	 * - clear: removes every matching meta row.
	 * - replace on a single-value (select) field: rewrites the row.
	 * - replace on a multi-value (multiselect) field: removes the old value
	 *   and adds the new one only when it is not already present, so a row
	 *   that already had both options does not gain a duplicate.
	 *
	 * @param int    $field_id Field post ID whose row meta is being rewritten.
	 * @param string $type     Field type (`select` or `multiselect`).
	 * @param string $from     Existing option value to migrate away from.
	 * @param string $action   `clear` or `replace`.
	 * @param string $to       New value when `$action` is `replace`.
	 * @return int Number of rows touched.
	 */
	private function migrate_rows( int $field_id, string $type, string $from, string $action, string $to ): int {
		$meta_key      = "field-{$field_id}";
		$is_multivalue = 'multiselect' === $type;
		$touched       = 0;

		$row_ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array( 'draft', 'pending', 'private', 'publish', 'future', 'inherit', Documents::STATUS_ARCHIVED ),
				'posts_per_page' => -1,
				'fields'         => 'ids',
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- bounded migration over Cortext rows.
				'meta_query'     => array(
					array(
						'key'     => $meta_key,
						'value'   => $from,
						'compare' => '=',
					),
				),
			)
		);

		foreach ( $row_ids as $row_id ) {
			$row_id = (int) $row_id;
			if ( 'clear' === $action ) {
				if ( delete_post_meta( $row_id, $meta_key, wp_slash( $from ) ) ) {
					++$touched;
				}
				continue;
			}

			// Replace branch.
			if ( $is_multivalue ) {
				$existing = get_post_meta( $row_id, $meta_key, false );
				$has_to   = is_array( $existing ) && in_array( $to, $existing, true );
				if ( delete_post_meta( $row_id, $meta_key, wp_slash( $from ) ) ) {
					++$touched;
				}
				if ( ! $has_to ) {
					add_post_meta( $row_id, $meta_key, wp_slash( $to ) );
				}
			} elseif ( update_post_meta( $row_id, $meta_key, wp_slash( $to ) ) ) {
					++$touched;
			}
		}

		return $touched;
	}

	private function count_rows_with_value( int $field_id, string $value ): int {
		$meta_key = "field-{$field_id}";
		$row_ids  = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array( 'draft', 'pending', 'private', 'publish', 'future', 'inherit', Documents::STATUS_ARCHIVED ),
				'posts_per_page' => -1,
				'fields'         => 'ids',
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- bounded count over Cortext rows.
				'meta_query'     => array(
					array(
						'key'     => $meta_key,
						'value'   => $value,
						'compare' => '=',
					),
				),
			)
		);
		return count( $row_ids );
	}

	/**
	 * Turns a collection's sub-items on or off. The first time, it adds the
	 * Parent and Sub-items properties; after that it uses the ones there are.
	 *
	 * @param WP_REST_Request $request Request with `enabled`.
	 * @return WP_REST_Response|WP_Error `sub_items` with the property keys, or null when off.
	 */
	public function set_sub_items( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$collection_id = (int) $request->get_param( 'collection_id' );
		$collection    = $this->require_collection( $collection_id );
		if ( is_wp_error( $collection ) ) {
			return $collection;
		}

		if ( ! $request->get_param( 'enabled' ) ) {
			SubItems::turn_off( $collection_id );
		} elseif ( ! SubItems::turn_on_again( $collection_id ) ) {
			// A document has one parent and any number of sub-items.
			$relation = new WP_REST_Request( 'POST', $request->get_route() );
			$relation->set_param( 'related_collection_id', $collection_id );
			$relation->set_param( 'relation_multiple', false );
			$relation->set_param( 'reverse_multiple', true );
			$relation->set_param( 'reverse_title', __( 'Sub-items', 'cortext' ) );
			$created = $this->create_relation( $relation, $collection_id, __( 'Parent', 'cortext' ) );
			if ( is_wp_error( $created ) ) {
				return $created;
			}
			SubItems::turn_on( $collection_id, (int) $created->get_data()['id'] );
		}

		return new WP_REST_Response( array( 'sub_items' => SubItems::definition( $collection_id ) ) );
	}

	private function create_relation(
		WP_REST_Request $request,
		int $collection_id,
		string $title,
		?string $insert_after_id = null
	): WP_REST_Response|WP_Error {
		$target_collection_id = (int) $request->get_param( 'related_collection_id' );
		$target_or_error      = $this->require_collection( $target_collection_id );
		if ( is_wp_error( $target_or_error ) ) {
			return new WP_Error(
				'cortext_relation_target_required',
				__( 'Relation target collection is required.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		// The relation adds a reverse property to the target collection.
		if ( ! current_user_can( 'edit_post', $target_collection_id ) ) {
			return new WP_Error(
				'cortext_relation_target_forbidden',
				__( 'Sorry, you are not allowed to link to this collection.', 'cortext' ),
				array( 'status' => rest_authorization_required_code() )
			);
		}
		$target_read_only_error = $this->read_only_collection_error( $target_collection_id );
		if ( $target_read_only_error instanceof WP_Error ) {
			return $target_read_only_error;
		}

		$source_collection = get_post( $collection_id );
		$source_title      = $source_collection instanceof WP_Post ? $source_collection->post_title : '';
		$reverse_title     = trim( sanitize_text_field( (string) $request->get_param( 'reverse_title' ) ) );
		if ( '' === $reverse_title ) {
			$reverse_title = trim(
				sprintf(
					/* translators: %s: collection name */
					__( 'Related %s', 'cortext' ),
					'' !== $source_title ? $source_title : __( 'items', 'cortext' )
				)
			);
		}

		$source_multiple_param  = $request->get_param( 'relation_multiple' );
		$reverse_multiple_param = $request->get_param( 'reverse_multiple' );
		$source_multiple        = null === $source_multiple_param ? true : Relations::is_truthy( $source_multiple_param );
		$reverse_multiple       = null === $reverse_multiple_param ? true : Relations::is_truthy( $reverse_multiple_param );
		$source_description     = sanitize_textarea_field( (string) $request->get_param( 'description' ) );
		$reverse_description    = sanitize_textarea_field( (string) $request->get_param( 'reverse_description' ) );

		$source_meta  = array(
			'type'                  => 'relation',
			'related_collection_id' => (string) $target_collection_id,
			'relation_multiple'     => $source_multiple ? '1' : '0',
		);
		$reverse_meta = array(
			'type'                  => 'relation',
			'related_collection_id' => (string) $collection_id,
			'relation_multiple'     => $reverse_multiple ? '1' : '0',
		);
		if ( '' !== $source_description ) {
			$source_meta['description'] = $source_description;
		}
		if ( '' !== $reverse_description ) {
			$reverse_meta['description'] = $reverse_description;
		}

		$source_id = $this->insert_and_attach_id( $collection_id, $title, $source_meta, $insert_after_id );
		if ( is_wp_error( $source_id ) ) {
			return $source_id;
		}

		$reverse_id = $this->insert_and_attach_id( $target_collection_id, $reverse_title, $reverse_meta );
		if ( is_wp_error( $reverse_id ) ) {
			$this->detach_field( $collection_id, $source_id );
			wp_delete_post( $source_id, true );
			return $reverse_id;
		}

		$linked_source  = update_post_meta( $source_id, 'relation_reverse_field_id', (string) $reverse_id );
		$linked_reverse = update_post_meta( $reverse_id, 'relation_reverse_field_id', (string) $source_id );
		if ( false === $linked_source || false === $linked_reverse ) {
			$this->detach_field( $collection_id, $source_id );
			$this->detach_field( $target_collection_id, $reverse_id );
			wp_delete_post( $source_id, true );
			wp_delete_post( $reverse_id, true );
			return new WP_Error(
				'cortext_relation_link_failed',
				__( 'Couldn\'t link the relation properties.', 'cortext' ),
				array( 'status' => 500 )
			);
		}

		return $this->field_response( $source_id, $title, 'relation' );
	}

	private function create_rollup(
		WP_REST_Request $request,
		int $collection_id,
		string $title,
		?string $insert_after_id = null
	): WP_REST_Response|WP_Error {
		$relation_field_id = (int) $request->get_param( 'rollup_relation_field_id' );
		$target_field_id   = self::rollup_target_param( $request->get_param( 'rollup_target_field_id' ) );
		$aggregator        = (string) $request->get_param( 'rollup_aggregator' );
		if ( '' === $aggregator ) {
			$aggregator = 'count';
		}

		$validation = $this->validate_rollup_config(
			$collection_id,
			$relation_field_id,
			$target_field_id,
			$aggregator
		);
		if ( is_wp_error( $validation ) ) {
			return $validation;
		}

		if ( Relations::targets_hidden_collection( $relation_field_id ) ) {
			return self::hidden_collection_error();
		}

		$meta = array(
			'type'                     => 'rollup',
			'rollup_relation_field_id' => (string) $relation_field_id,
			'rollup_aggregator'        => $aggregator,
		);
		if ( Field::ROLLUP_TITLE_TARGET === $target_field_id ) {
			$meta['rollup_target_type'] = Field::ROLLUP_TITLE_TARGET;
		} elseif ( $target_field_id > 0 ) {
			$meta['rollup_target_field_id'] = (string) $target_field_id;
			$meta                           = array_merge( $meta, $this->rollup_target_meta( $target_field_id ) );
		}

		return $this->insert_and_attach( $collection_id, $title, $meta, $insert_after_id );
	}

	private function create_formula(
		WP_REST_Request $request,
		int $collection_id,
		string $title,
		?string $insert_after_id = null
	): WP_REST_Response|WP_Error {
		$expression = $this->sanitize_formula_expression( $request->get_param( 'expression' ) );
		if ( '' === trim( $expression ) ) {
			return $this->formula_expression_required_error();
		}

		$field_id = $this->insert_and_attach_id(
			$collection_id,
			$title,
			array( 'type' => 'formula' ),
			$insert_after_id
		);
		if ( is_wp_error( $field_id ) ) {
			return $field_id;
		}

		$compiled = $this->compile_formula_or_error( $expression, $collection_id, (int) $field_id );
		if ( ! is_wp_error( $compiled ) && self::formula_reads_hidden_collection( $compiled ) ) {
			$compiled = self::hidden_collection_error();
		}
		if ( is_wp_error( $compiled ) ) {
			$this->detach_field( $collection_id, (int) $field_id );
			wp_delete_post( (int) $field_id, true );
			return $compiled;
		}

		FormulaCompiler::persist( (int) $field_id, $expression, $compiled );
		FormulaMaterializer::recompute_collection( $collection_id );

		return $this->field_response( (int) $field_id, $title, 'formula' );
	}

	/**
	 * Whether a compiled formula reads a collection the current user can't,
	 * through a relation or a rollup, its own or a linked document's.
	 *
	 * @param array $compiled Compiled formula.
	 */
	private static function formula_reads_hidden_collection( array $compiled ): bool {
		foreach ( $compiled['refs'] as $ref ) {
			if ( isset( $ref['id'] ) && Relations::reads_hidden_collection( (int) $ref['id'] ) ) {
				return true;
			}
		}
		return false;
	}

	private static function hidden_collection_error(): WP_Error {
		return new WP_Error(
			'cortext_field_target_forbidden',
			__( 'Sorry, you are not allowed to read the collection this property uses.', 'cortext' ),
			array( 'status' => rest_authorization_required_code() )
		);
	}

	private function sanitize_formula_expression( mixed $expression ): string {
		return Field::sanitize_formula_expression( $expression );
	}

	private function formula_expression_required_error(): WP_Error {
		return new WP_Error(
			'cortext_formula_expression_required',
			__( 'Enter a formula.', 'cortext' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Compiles a formula expression and converts parser errors to REST errors.
	 *
	 * @param string $expression    Formula expression text.
	 * @param int    $collection_id Collection post ID.
	 * @param int    $field_id      Formula field post ID.
	 * @param array  $previous_refs Previously resolved prop refs keyed by name.
	 * @param array  $formula_overrides Compiled formula metadata not yet persisted.
	 * @return array{ast:array<string,mixed>,deps:int[],result_type:string,volatile:bool,refs:array<string,array<string,mixed>>}|WP_Error
	 */
	private function compile_formula_or_error( string $expression, int $collection_id, int $field_id, array $previous_refs = array(), array $formula_overrides = array() ): array|WP_Error {
		try {
			return ( new FormulaCompiler() )->compile( $expression, $collection_id, $field_id, $previous_refs, $formula_overrides );
		} catch ( FormulaError $error ) {
			return new WP_Error(
				$error->formula_code(),
				$error->getMessage(),
				array( 'status' => 400 )
			);
		}
	}

	/**
	 * Recompiles every formula that depends on a changed formula or rollup,
	 * using the pending compiled metadata in memory so we can reject the edit
	 * before persisting stale downstream formulas.
	 *
	 * @param int   $collection_id Collection post ID.
	 * @param int   $root_field_id Formula or rollup field post ID being edited.
	 * @param array $root_compiled Pending compiled metadata for an edited
	 *                             formula; empty for a rollup, whose new
	 *                             settings are already stored.
	 * @return array<int,array{expression:string,compiled:array<string,mixed>}>|WP_Error
	 */
	private function compile_dependent_formulas_or_error( int $collection_id, int $root_field_id, array $root_compiled ): array|WP_Error {
		$compiled_by_id = array( $root_field_id => $root_compiled );
		$compiled_plan  = array();

		foreach ( $this->dependent_formula_ids_in_order( $collection_id, $root_field_id ) as $dependent_field_id ) {
			$expression = (string) get_post_meta( $dependent_field_id, 'expression', true );
			$compiled   = $this->compile_formula_or_error(
				$expression,
				$collection_id,
				$dependent_field_id,
				FormulaCompiler::stored_refs( $dependent_field_id ),
				$compiled_by_id
			);
			if ( is_wp_error( $compiled ) ) {
				$title = get_the_title( $dependent_field_id );
				if ( '' === $title ) {
					$title = '#' . $dependent_field_id;
				}
				return new WP_Error(
					'cortext_formula_dependent_invalid',
					sprintf(
						/* translators: 1: dependent formula property title, 2: formula error message. */
						__( 'Changing this would break “%1$s”: %2$s', 'cortext' ),
						$title,
						$compiled->get_error_message()
					),
					array(
						'status'             => 400,
						'dependent_field_id' => $dependent_field_id,
						'dependent_code'     => $compiled->get_error_code(),
					)
				);
			}

			$compiled_by_id[ $dependent_field_id ] = $compiled;
			$compiled_plan[ $dependent_field_id ]  = array(
				'expression' => $expression,
				'compiled'   => $compiled,
			);
		}

		return $compiled_plan;
	}

	/**
	 * Finds formulas that transitively depend on a formula or rollup,
	 * dependency-first.
	 *
	 * @param int $collection_id Collection post ID.
	 * @param int $root_field_id Formula or rollup field post ID that changed.
	 * @return int[]
	 */
	private function dependent_formula_ids_in_order( int $collection_id, int $root_field_id ): array {
		$formula_ids = array();
		$deps_by_id  = array();
		foreach ( Document::collection_field_ids( $collection_id ) as $raw_field_id ) {
			$field_id = (int) $raw_field_id;
			if ( $field_id < 1 || 'formula' !== (string) get_post_meta( $field_id, 'type', true ) ) {
				continue;
			}
			$formula_ids[]           = $field_id;
			$deps_by_id[ $field_id ] = $this->stored_formula_deps( $field_id );
		}

		$dependent_set = array();
		$changed       = true;
		while ( $changed ) {
			$changed = false;
			foreach ( $deps_by_id as $field_id => $deps ) {
				if ( $field_id === $root_field_id || isset( $dependent_set[ $field_id ] ) ) {
					continue;
				}
				foreach ( $deps as $dep_id ) {
					if ( $dep_id === $root_field_id || isset( $dependent_set[ $dep_id ] ) ) {
						$dependent_set[ $field_id ] = true;
						$changed                    = true;
						break;
					}
				}
			}
		}

		$ordered = array();
		$visited = array();
		$visit   = function ( int $field_id ) use ( &$visit, &$deps_by_id, &$dependent_set, &$visited, &$ordered ): void {
			if ( isset( $visited[ $field_id ] ) ) {
				return;
			}
			$visited[ $field_id ] = true;
			foreach ( $deps_by_id[ $field_id ] ?? array() as $dep_id ) {
				if ( isset( $dependent_set[ $dep_id ] ) ) {
					$visit( (int) $dep_id );
				}
			}
			$ordered[] = $field_id;
		};

		foreach ( $formula_ids as $field_id ) {
			if ( isset( $dependent_set[ $field_id ] ) ) {
				$visit( $field_id );
			}
		}

		return $ordered;
	}

	/**
	 * Reads stored formula dependency field IDs.
	 *
	 * @param int $field_id Formula field post ID.
	 * @return int[]
	 */
	private function stored_formula_deps( int $field_id ): array {
		$raw = (string) get_post_meta( $field_id, 'formula_dep_field_ids', true );
		if ( '' === $raw ) {
			return array();
		}
		$decoded = json_decode( $raw, true );
		return is_array( $decoded ) ? array_values( array_filter( array_map( 'intval', $decoded ) ) ) : array();
	}

	/**
	 * Copies target display metadata onto the rollup field so table rendering
	 * does not need to fetch the target field later.
	 *
	 * @param int $target_field_id Rollup target field post ID.
	 * @return array<string,string>
	 */
	private function rollup_target_meta( int $target_field_id ): array {
		$target_type = (string) get_post_meta( $target_field_id, 'type', true );
		$meta        = array();
		if ( '' !== $target_type ) {
			$meta['rollup_target_type'] = $target_type;
		}

		foreach ( self::ROLLUP_TARGET_META_MAP as $source_key => $rollup_key ) {
			$value = get_post_meta( $target_field_id, $source_key, true );
			if ( '' !== $value && null !== $value ) {
				$meta[ $rollup_key ] = (string) $value;
			}
		}

		return $meta;
	}

	/**
	 * Rebuilds the cached target snapshot on every rollup that reads a field,
	 * and records whether each one still has a workable configuration.
	 *
	 * A rollup copies its target's type, options, and formats at configuration
	 * time so rendering a row does not have to fetch the target field. Changing
	 * that target's type or options leaves the copy describing a shape the
	 * field no longer has, which is how a rollup ends up formatting values it
	 * never held.
	 *
	 * @param int $target_field_id Field whose type or options just changed.
	 */
	private function refresh_rollup_snapshots_for_target( int $target_field_id ): void {
		$dependents = ( new Field() )->rollup_ids_targeting( $target_field_id );
		if ( count( $dependents ) === 0 ) {
			return;
		}

		$fresh = $this->rollup_target_meta( $target_field_id );
		foreach ( $dependents as $rollup_id ) {
			$this->write_rollup_target_snapshot( $rollup_id, $fresh );
			$this->record_rollup_validity( $rollup_id );
		}
	}

	/**
	 * Replaces a rollup's copy of its target's setup. Keys missing from the
	 * fresh copy are deleted, so nothing from a previous target lingers.
	 *
	 * @param int                  $rollup_id Rollup field post ID.
	 * @param array<string,string> $fresh     Output of `rollup_target_meta()`.
	 */
	private function write_rollup_target_snapshot( int $rollup_id, array $fresh ): void {
		$snapshot_keys = array_merge(
			array( 'rollup_target_type' ),
			array_values( self::ROLLUP_TARGET_META_MAP )
		);
		foreach ( $snapshot_keys as $key ) {
			if ( isset( $fresh[ $key ] ) ) {
				update_post_meta( $rollup_id, $key, wp_slash( $fresh[ $key ] ) );
				continue;
			}
			delete_post_meta( $rollup_id, $key );
		}
	}

	/**
	 * Flags a rollup whose stored configuration stopped validating, so the read
	 * path can render it empty and the field editor can offer a repair instead
	 * of aggregating over a target that changed shape underneath it. The flag
	 * holds the reason (the validation error code without its
	 * `cortext_rollup_` prefix) so the hint can say what to fix.
	 *
	 * @param int $rollup_id Rollup field post ID.
	 */
	private function record_rollup_validity( int $rollup_id ): void {
		// A rollup stored without an aggregator reads as a count.
		$aggregator = (string) get_post_meta( $rollup_id, 'rollup_aggregator', true );
		$valid      = $this->validate_rollup_config(
			$this->collection_id_for_field( $rollup_id ),
			(int) get_post_meta( $rollup_id, 'rollup_relation_field_id', true ),
			Field::rollup_target( $rollup_id ),
			'' === $aggregator ? 'count' : $aggregator
		);

		if ( is_wp_error( $valid ) ) {
			update_post_meta(
				$rollup_id,
				'rollup_invalid',
				(string) preg_replace( '/^cortext_rollup_/', '', (string) $valid->get_error_code() )
			);
			return;
		}

		delete_post_meta( $rollup_id, 'rollup_invalid' );
	}

	private function validate_rollup_config(
		int $collection_id,
		int $relation_field_id,
		int|string $target_field_id,
		string $aggregator
	): bool|WP_Error {
		if ( ! in_array( $aggregator, self::ROLLUP_AGGREGATORS, true ) ) {
			return new WP_Error(
				'cortext_rollup_aggregator_invalid',
				__( 'Rollup aggregator is invalid.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$collection_fields = Document::collection_field_ids( $collection_id );
		if ( ! in_array( $relation_field_id, $collection_fields, true ) ) {
			return new WP_Error(
				'cortext_rollup_relation_invalid',
				__( 'Rollup source relation must belong to this collection.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		if ( 'relation' !== (string) get_post_meta( $relation_field_id, 'type', true ) ) {
			return new WP_Error(
				'cortext_rollup_source_not_relation',
				__( 'Rollups need a relation property.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		if ( Field::ROLLUP_TITLE_TARGET === $target_field_id ) {
			return self::rollup_target_error( $aggregator, Field::ROLLUP_TITLE_TARGET ) ?? true;
		}
		if ( 'count' === $aggregator && $target_field_id < 1 ) {
			return true;
		}
		if ( $target_field_id < 1 ) {
			return new WP_Error(
				'cortext_rollup_target_required',
				__( 'Pick a property to roll up.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$target_collection_id = (int) get_post_meta( $relation_field_id, 'related_collection_id', true );
		$target_fields        = Document::collection_field_ids( $target_collection_id );
		if ( ! in_array( $target_field_id, $target_fields, true ) ) {
			return new WP_Error(
				'cortext_rollup_target_invalid',
				__( 'Pick a property from the related collection.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$error = self::rollup_target_error( $aggregator, (string) get_post_meta( $target_field_id, 'type', true ) );
		return $error ?? true;
	}

	/**
	 * Why a rollup's calculation can't read a property of this type, or
	 * null when it can. Imports check this before creating a rollup too.
	 *
	 * @param string $aggregator  Rollup aggregator.
	 * @param string $target_type Type of the property it reads.
	 */
	public static function rollup_target_error( string $aggregator, string $target_type ): ?WP_Error {
		if ( 'rollup' === $target_type ) {
			return new WP_Error(
				'cortext_rollup_of_rollup_unsupported',
				__( 'Rollups cannot target other rollups.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		if ( 'files' === $target_type ) {
			return new WP_Error(
				'cortext_rollup_of_files_unsupported',
				__( 'Rollups cannot target files properties.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		if ( 'person' === $target_type ) {
			return new WP_Error(
				'cortext_rollup_of_person_unsupported',
				__( 'Rollups cannot target person properties.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		if ( in_array( $aggregator, self::ROLLUP_NUMERIC_AGGREGATORS, true ) && 'number' !== $target_type ) {
			return new WP_Error(
				'cortext_rollup_target_must_be_number',
				__( 'Numeric rollups need a number property.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		if ( in_array( $aggregator, self::ROLLUP_DATE_AGGREGATORS, true ) && ! in_array( $target_type, array( 'date', 'datetime' ), true ) ) {
			return new WP_Error(
				'cortext_rollup_target_must_be_date',
				__( 'Date rollups need a date property.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		if ( in_array( $aggregator, self::ROLLUP_CHECKBOX_AGGREGATORS, true ) && 'checkbox' !== $target_type ) {
			return new WP_Error(
				'cortext_rollup_target_must_be_checkbox',
				__( 'Checkbox rollups need a checkbox property.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		return null;
	}

	/**
	 * Inserts a new field post and attaches it to the collection.
	 *
	 * If the attach step fails the just-created field post is force-deleted so
	 * callers never observe an orphan field. When `$insert_after_id` is set the
	 * new field's string ID is spliced into the collection's `meta.fields`
	 * directly after that ID; otherwise it appends to the end.
	 *
	 * @param int                  $collection_id   Collection post ID.
	 * @param string               $title           Field title.
	 * @param array<string,string> $meta            Meta keys to write on the new field.
	 * @param string|null          $insert_after_id String ID to insert after, or null to append.
	 */
	private function insert_and_attach(
		int $collection_id,
		string $title,
		array $meta,
		?string $insert_after_id = null
	): WP_REST_Response|WP_Error {
		$field_id = $this->insert_and_attach_id( $collection_id, $title, $meta, $insert_after_id );
		if ( is_wp_error( $field_id ) ) {
			return $field_id;
		}

		return $this->field_response( $field_id, $title, isset( $meta['type'] ) ? $meta['type'] : '' );
	}

	/**
	 * Inserts a field post and attaches it to a collection.
	 *
	 * @param int                  $collection_id   Collection post ID.
	 * @param string               $title           Field title.
	 * @param array<string,string> $meta Meta keys to write on the new field.
	 * @param string|null          $insert_after_id String ID to insert after, or null to append.
	 * @return int|WP_Error
	 */
	private function insert_and_attach_id(
		int $collection_id,
		string $title,
		array $meta,
		?string $insert_after_id = null
	): int|WP_Error {
		$field_id = wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_parent' => $collection_id,
				// `meta_input` unslashes every value, JSON escapes included.
				'meta_input'  => wp_slash( $meta ),
			),
			true
		);

		if ( is_wp_error( $field_id ) ) {
			return $field_id;
		}

		$attached = $this->attach_field( $collection_id, (int) $field_id, $insert_after_id );
		if ( ! $attached ) {
			$this->detach_field( $collection_id, (int) $field_id );
			wp_delete_post( (int) $field_id, true );
			return new WP_Error(
				'cortext_field_attach_failed',
				__( 'Couldn\'t add the property to the collection.', 'cortext' ),
				array( 'status' => 500 )
			);
		}

		return (int) $field_id;
	}

	private function field_response( int $field_id, string $title, string $type ): WP_REST_Response {
		$field = get_post( (int) $field_id );

		return new WP_REST_Response(
			array(
				'id'    => (int) $field_id,
				'title' => $field instanceof WP_Post ? $field->post_title : $title,
				'type'  => $type,
			),
			201
		);
	}

	private function attach_field( int $collection_id, int $field_id, ?string $insert_after_id ): bool {
		$field_id_str = (string) $field_id;

		if ( null === $insert_after_id ) {
			$result = add_post_meta( $collection_id, 'cortext_fields', $field_id_str );
			return false !== $result;
		}

		$insert_after = (int) $insert_after_id;
		$existing     = Document::collection_field_ids( $collection_id );
		$reordered    = array();
		$inserted     = false;
		foreach ( $existing as $id ) {
			$reordered[] = (string) $id;
			if ( $id === $insert_after ) {
				$reordered[] = $field_id_str;
				$inserted    = true;
			}
		}

		// Source ID disappeared between `duplicate()`'s validation and
		// this re-read (race, or a meta_query filter quirk). Don't write
		// `$reordered` — that would silently drop the new ID. Caller
		// force-deletes the orphan field post.
		if ( ! $inserted ) {
			return false;
		}

		// WordPress doesn't expose an atomic multi-value meta update; the
		// sequence is delete-then-add. If a re-add fails (filter, DB
		// error), best-effort restore the previous list so the schema
		// isn't lost.
		delete_post_meta( $collection_id, 'cortext_fields' );
		foreach ( $reordered as $id ) {
			if ( false === add_post_meta( $collection_id, 'cortext_fields', $id ) ) {
				delete_post_meta( $collection_id, 'cortext_fields' );
				foreach ( $existing as $rollback_id ) {
					add_post_meta( $collection_id, 'cortext_fields', (string) $rollback_id );
				}
				return false;
			}
		}

		return true;
	}

	private function detach_field( int $collection_id, int $field_id ): void {
		delete_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
	}

	private function require_collection( int $collection_id ): WP_Post|WP_Error {
		$collection = get_post( $collection_id );
		if ( ! $collection instanceof WP_Post || ! Document::is_collection_post( $collection ) ) {
			return new WP_Error(
				'cortext_collection_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		return $collection;
	}

	/**
	 * Loose variant of `require_collection`: accepts any `crtxt_document`,
	 * even one that does not yet have `cortext_fields`. Used by the field
	 * `create` handler, where the first field is what promotes the document
	 * into a collection.
	 *
	 * @param int $collection_id Candidate document id.
	 */
	private function require_collection_document( int $collection_id ): WP_Post|WP_Error {
		$collection = get_post( $collection_id );
		if ( ! $collection instanceof WP_Post || Document::POST_TYPE !== $collection->post_type ) {
			return new WP_Error(
				'cortext_collection_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		return $collection;
	}

	private function type_supports_options( string $type ): bool {
		return 'select' === $type || 'multiselect' === $type;
	}
}
