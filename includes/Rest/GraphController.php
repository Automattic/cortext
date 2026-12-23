<?php
/**
 * REST endpoint for the graph of links between documents.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Admin\Screen;
use Cortext\Graph\CardProperties;
use Cortext\Graph\Graph;
use Cortext\Graph\GraphEdges;
use Cortext\Graph\RelatedDocuments;
use Cortext\PostType\Document;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;

final class GraphController {

	private const NAMESPACE = 'cortext/v1';

	private Graph $graph;
	private RelatedDocuments $related;

	public function __construct( ?Graph $graph = null, ?RelatedDocuments $related = null ) {
		$this->graph   = $graph ?? new Graph();
		$this->related = $related ?? new RelatedDocuments();
	}

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/graph',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_graph' ),
					'permission_callback' => array( $this, 'can_read' ),
					'args'                => array(
						'center' => array(
							'description' => __( 'Document to center the graph on. Leave out for the whole workspace.', 'cortext' ),
							'type'        => 'integer',
							'minimum'     => 1,
						),
						'depth'  => array(
							'description' => __( 'How many links away from the center to go.', 'cortext' ),
							'type'        => 'integer',
							'minimum'     => 1,
							'maximum'     => Graph::MAX_DEPTH,
							'default'     => 1,
						),
						'types'  => array(
							'description' => __( 'Kinds of links to include.', 'cortext' ),
							'type'        => 'array',
							'items'       => array(
								'type' => 'string',
								'enum' => GraphEdges::TYPES,
							),
							'default'     => GraphEdges::TYPES,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/graph/(?P<center>\d+)/properties',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_properties' ),
					'permission_callback' => array( $this, 'can_read' ),
					'args'                => array(
						'center' => array(
							'description' => __( 'Document to read the properties of.', 'cortext' ),
							'type'        => 'integer',
							'minimum'     => 1,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/graph/(?P<center>\d+)/related',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_related' ),
					'permission_callback' => array( $this, 'can_read' ),
					'args'                => array(
						'center' => array(
							'description' => __( 'Document to find related ones for.', 'cortext' ),
							'type'        => 'integer',
							'minimum'     => 1,
						),
					),
				),
			)
		);
	}

	/**
	 * Workspace members can see the graph. A center they can't read is refused.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return bool|WP_Error
	 */
	public function can_read( WP_REST_Request $request ) {
		if ( ! current_user_can( Screen::CAPABILITY ) ) {
			return false;
		}

		$center = (int) $request->get_param( 'center' );
		if ( $center < 1 ) {
			return true;
		}

		$post = get_post( $center );
		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return current_user_can( 'read_post', $center );
	}

	public function get_graph( WP_REST_Request $request ): WP_REST_Response {
		$center = (int) $request->get_param( 'center' );
		$types  = (array) $request->get_param( 'types' );

		$graph = $center > 0
			? $this->graph->around( $center, (int) $request->get_param( 'depth' ), $types, Graph::LIMIT )
			: $this->graph->workspace( $types, Graph::LIMIT );

		return new WP_REST_Response( $graph, 200 );
	}

	/**
	 * The few properties a document's card shows, as text.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function get_properties( WP_REST_Request $request ): WP_REST_Response {
		$post = get_post( (int) $request->get_param( 'center' ) );
		return new WP_REST_Response( ( new CardProperties() )->for_document( $post ), 200 );
	}

	/**
	 * A few documents to go to from this one: the ones it links to and that
	 * link to it, or a collection's last edited rows.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function get_related( WP_REST_Request $request ): WP_REST_Response {
		$post = get_post( (int) $request->get_param( 'center' ) );
		return new WP_REST_Response( array( 'documents' => $this->related->for_document( $post ) ), 200 );
	}
}
