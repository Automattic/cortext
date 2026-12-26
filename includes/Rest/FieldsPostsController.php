<?php
/**
 * Core posts controller for `crtxt_field` that reads each property by its
 * collection.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use WP_Query;
use WP_REST_Posts_Controller;

/**
 * Same routes, schema and writes as `WP_REST_Posts_Controller`. Core lets
 * everyone read a published post; a property follows its collection whatever
 * its own status, see `Field::map_field_caps_to_collection()`.
 */
final class FieldsPostsController extends WP_REST_Posts_Controller {

	/**
	 * Whether the current user can read a property.
	 *
	 * @param \WP_Post $post Property.
	 */
	public function check_read_permission( $post ) {
		return current_user_can( 'read_post', $post->ID ) && parent::check_read_permission( $post );
	}

	/**
	 * Limits lists to the properties the user can read, so totals and pages
	 * count the same ones the response carries.
	 *
	 * @param array                 $prepared_args Query args so far.
	 * @param \WP_REST_Request|null $request       Full request object.
	 * @return array
	 */
	protected function prepare_items_query( $prepared_args = array(), $request = null ) {
		$args = parent::prepare_items_query( $prepared_args, $request );
		if ( current_user_can( get_post_type_object( $this->post_type )->cap->read_private_posts ) ) {
			return $args;
		}

		$matches = new WP_Query(
			array(
				'posts_per_page' => -1,
				'paged'          => 1,
				'offset'         => 0,
				'no_found_rows'  => true,
				'fields'         => 'all',
			) + $args
		);
		$ids     = array();
		foreach ( $matches->posts as $post ) {
			if ( $this->check_read_permission( $post ) ) {
				$ids[] = $post->ID;
			}
		}
		// An empty `post__in` matches everything.
		$args['post__in'] = count( $ids ) > 0 ? $ids : array( 0 );
		return $args;
	}
}
