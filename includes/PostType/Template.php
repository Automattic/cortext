<?php
/**
 * Registers the hidden template post type shared by page and row templates.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Templates;

final class Template {

	public const POST_TYPE = 'crtxt_template';

	public const META_KIND          = 'cortext_template_kind';
	public const META_COLLECTION_ID = 'cortext_template_collection_id';
	public const META_FIELD_VALUES  = 'cortext_template_field_values';
	// Not registered, so only the templates endpoint writes it. REST reads it
	// through the read-only `cortext_is_default` field.
	public const META_IS_DEFAULT = '_cortext_template_default';

	public const IS_DEFAULT_REST_FIELD = 'cortext_is_default';
	public const EXCERPT_REST_FIELD    = 'cortext_excerpt';
	public const HYDRATED_REST_FIELD   = 'cortext_hydrated_meta';

	public function register(): void {
		add_action( 'init', array( $this, 'register_post_type' ) );
		add_action( 'init', array( $this, 'register_meta' ), 11 );
		add_filter( 'rest_pre_insert_' . self::POST_TYPE, array( $this, 'check_rest_write' ), 10, 2 );
		add_filter( 'rest_' . self::POST_TYPE . '_query', array( $this, 'apply_query_filters' ), 10, 2 );
		add_filter( 'rest_' . self::POST_TYPE . '_collection_params', array( $this, 'expose_query_params' ) );
		add_action( 'rest_api_init', array( $this, 'register_rest_fields' ) );
	}

	public function register_rest_fields(): void {
		register_rest_field(
			self::POST_TYPE,
			self::IS_DEFAULT_REST_FIELD,
			array(
				'get_callback' => static fn( array $record ): bool => '1' === (string) get_post_meta( (int) $record['id'], self::META_IS_DEFAULT, true ),
				'schema'       => array(
					'description' => __( 'Whether New starts from this template.', 'cortext' ),
					'type'        => 'boolean',
					'context'     => array( 'view', 'edit' ),
					'readonly'    => true,
				),
			)
		);
		register_rest_field(
			self::POST_TYPE,
			self::EXCERPT_REST_FIELD,
			array(
				'get_callback' => static fn( array $record ): string => Documents::build_template_excerpt( get_post( (int) $record['id'] ) ),
				'schema'       => array(
					'description' => __( 'How the template starts: its text, with its inline tokens as HTML.', 'cortext' ),
					'type'        => 'string',
					'context'     => array( 'view', 'edit' ),
					'readonly'    => true,
				),
			)
		);
		register_rest_field(
			self::POST_TYPE,
			self::HYDRATED_REST_FIELD,
			array(
				'get_callback' => static fn( array $record ): object => (object) ( new Templates() )->hydrated_values( get_post( (int) $record['id'] ) ),
				'schema'       => array(
					'description' => __( 'The files and people in the default values, ready to show.', 'cortext' ),
					'type'        => 'object',
					'context'     => array( 'edit' ),
					'readonly'    => true,
				),
			)
		);
	}

	/**
	 * Lists only the templates of a kind and, for rows, of a collection.
	 *
	 * @param array            $args    Query arguments.
	 * @param \WP_REST_Request $request The list request.
	 * @return array Query arguments.
	 */
	public function apply_query_filters( array $args, \WP_REST_Request $request ): array {
		$meta_query = $args['meta_query'] ?? array();
		$kind       = $request->get_param( 'cortext_kind' );
		$collection = (int) $request->get_param( 'cortext_collection' );
		if ( null !== $kind && '' !== (string) $kind ) {
			$meta_query[] = array(
				'key'   => self::META_KIND,
				'value' => Templates::sanitize_kind( $kind ),
			);
		}
		if ( $collection > 0 ) {
			$meta_query[] = array(
				'key'   => self::META_COLLECTION_ID,
				'value' => (string) $collection,
			);
		}
		if ( array() !== $meta_query ) {
			$args['meta_query'] = $meta_query; // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
		}
		return $args;
	}

	public function expose_query_params( array $params ): array {
		$params['cortext_kind']       = array(
			'description' => __( 'Limit to templates of this kind.', 'cortext' ),
			'type'        => 'string',
			'enum'        => array( Templates::KIND_PAGE, Templates::KIND_ROW ),
		);
		$params['cortext_collection'] = array(
			'description' => __( 'Limit to row templates of this collection.', 'cortext' ),
			'type'        => 'integer',
			'minimum'     => 1,
		);
		return $params;
	}

	public function register_post_type(): void {
		register_post_type(
			self::POST_TYPE,
			array(
				'labels'                => array(
					'name'          => __( 'Cortext Templates', 'cortext' ),
					'singular_name' => __( 'Cortext Template', 'cortext' ),
				),
				'public'                => false,
				'publicly_queryable'    => false,
				'exclude_from_search'   => true,
				'show_ui'               => false,
				'show_in_menu'          => false,
				'show_in_rest'          => true,
				'rest_base'             => 'crtxt_templates',
				'rest_controller_class' => 'WP_REST_Posts_Controller',
				'has_archive'           => false,
				'hierarchical'          => false,
				'supports'              => array(
					'title',
					'editor',
					'custom-fields',
					// `menu_order` sets the order of the New menus.
					'page-attributes',
				),
				'capability_type'       => 'post',
				'capabilities'          => Document::CAPABILITIES,
				'map_meta_cap'          => true,
				'can_export'            => true,
				'delete_with_user'      => false,
			)
		);
	}

	/**
	 * Holds a template saved through `wp/v2` to the same rules as the
	 * templates endpoint, and saves its meta the way that endpoint would.
	 *
	 * @param \stdClass        $prepared_post Post about to be saved.
	 * @param \WP_REST_Request $request       The request saving it.
	 * @return \stdClass|\WP_Error The post, or why it can't be saved.
	 */
	public function check_rest_write( $prepared_post, $request ) {
		$meta = $request->get_param( 'meta' );
		$meta = is_array( $meta ) ? $meta : array();
		$id   = (int) ( $prepared_post->ID ?? 0 );

		// Title and content saves don't touch what the template is for.
		if ( $id > 0 && array() === array_intersect_key( $meta, array_flip( array( self::META_KIND, self::META_COLLECTION_ID, self::META_FIELD_VALUES ) ) ) ) {
			return $prepared_post;
		}

		$normalized = ( new Templates() )->normalize_meta( $meta, $id > 0 ? get_post( $id ) : null );
		if ( $normalized instanceof \WP_Error ) {
			return $normalized;
		}
		$request->set_param( 'meta', $normalized + $meta );
		return $prepared_post;
	}

	public function register_meta(): void {
		register_post_meta(
			self::POST_TYPE,
			self::META_KIND,
			array(
				'type'              => 'string',
				'single'            => true,
				'default'           => Templates::KIND_PAGE,
				'show_in_rest'      => array(
					'schema' => array(
						'type' => 'string',
						'enum' => array( Templates::KIND_PAGE, Templates::KIND_ROW ),
					),
				),
				'auth_callback'     => static fn(): bool => current_user_can( Document::CAPABILITY ),
				'sanitize_callback' => array( Templates::class, 'sanitize_kind' ),
			)
		);

		register_post_meta(
			self::POST_TYPE,
			self::META_COLLECTION_ID,
			array(
				'type'              => 'integer',
				'single'            => true,
				'default'           => 0,
				'show_in_rest'      => true,
				'auth_callback'     => static fn(): bool => current_user_can( Document::CAPABILITY ),
				'sanitize_callback' => static fn( $value ): int => max( 0, (int) $value ),
			)
		);

		register_post_meta(
			self::POST_TYPE,
			self::META_FIELD_VALUES,
			array(
				'type'              => 'object',
				'single'            => true,
				'default'           => array(),
				'show_in_rest'      => array(
					'schema' => array(
						'type'                 => 'object',
						'additionalProperties' => true,
					),
				),
				'auth_callback'     => static fn(): bool => current_user_can( Document::CAPABILITY ),
				'sanitize_callback' => array( Templates::class, 'sanitize_field_values' ),
			)
		);
	}
}
