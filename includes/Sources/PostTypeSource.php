<?php
/**
 * Synced collection source: the posts of a post type on this site.
 *
 * Each post is a row with the post's title, and its author, date, status,
 * terms and link as properties. The post itself is never copied or changed:
 * the row only points to it, and opening the row opens the post in its
 * usual editor. `PostTypeSync` keeps the rows current as posts change, so
 * the collection never goes stale; a sync is only needed to fill it in when
 * it's created, or to catch up with posts changed while the hooks were off.
 *
 * Who creates the collection must be able to edit everyone's posts of the
 * type, since its rows show drafts and private posts too.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sources;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Runtime\Features;
use WP_Error;
use WP_Post;

final class PostTypeSource implements Source {

	public const TYPE = 'post-type';

	/** Statuses whose posts are rows. */
	public const STATUSES = array( 'publish', 'future', 'draft', 'pending', 'private' );

	/** Option colors for the statuses. */
	private const STATUS_COLORS = array(
		'publish' => 'green',
		'future'  => 'blue',
		'draft'   => 'gray',
		'pending' => 'orange',
		'private' => 'purple',
	);

	private const PER_PAGE = 100;

	/**
	 * Adds the source to the ones synced collections can sync from.
	 *
	 * @param array<string,Source> $sources Sources by type.
	 */
	public static function register( $sources ): array {
		$sources = is_array( $sources ) ? $sources : array();
		// The desktop app hides what leads back to WordPress, like its posts.
		if ( ( new Features() )->wordpress_affordances_enabled() ) {
			$sources[ self::TYPE ] ??= new self();
		}
		return $sources;
	}

	public function name(): string {
		return __( 'This site', 'cortext' );
	}

	/**
	 * Post types a collection can show: the ones with an admin screen, other
	 * than Cortext's own and attachments.
	 *
	 * @return string[]
	 */
	public static function post_types(): array {
		return array_values(
			array_diff(
				get_post_types( array( 'show_ui' => true ) ),
				array( Document::POST_TYPE, Field::POST_TYPE, 'attachment', 'wp_block', 'wp_navigation', 'wp_template', 'wp_template_part' )
			)
		);
	}

	public function check( array $config, int $user_id ): array|WP_Error {
		$post_type = (string) ( $config['post_type'] ?? '' );
		if ( ! in_array( $post_type, self::post_types(), true ) ) {
			return new WP_Error( 'cortext_post_type_unknown', __( 'Pick a kind of content from this site.', 'cortext' ), array( 'status' => 400 ) );
		}
		if ( ! $this->can_sync( array( 'post_type' => $post_type ), $user_id ) ) {
			return new WP_Error( 'cortext_post_type_forbidden', __( 'Couldn\'t create it: that takes being able to edit everyone\'s posts of this kind.', 'cortext' ), array( 'status' => 403 ) );
		}
		return array( 'post_type' => $post_type );
	}

	public function can_sync( array $config, int $user_id ): bool {
		$type = get_post_type_object( (string) ( $config['post_type'] ?? '' ) );
		return null !== $type && user_can( $user_id, $type->cap->edit_others_posts );
	}

	public function label( array $config ): string {
		$type = get_post_type_object( (string) ( $config['post_type'] ?? '' ) );
		return null === $type ? (string) ( $config['post_type'] ?? '' ) : (string) $type->labels->name;
	}

	public function url( array $config ): string {
		return admin_url( 'edit.php?post_type=' . rawurlencode( (string) ( $config['post_type'] ?? '' ) ) );
	}

	public function row_url( array $config, string $id ): string {
		return (string) get_edit_post_link( (int) $id, 'raw' );
	}

	public function stale_after(): int {
		return 0;
	}

	public function schema( array $config ): array {
		$post_type = (string) ( $config['post_type'] ?? '' );
		$schema    = array();
		if ( post_type_supports( $post_type, 'author' ) ) {
			$schema[] = array(
				'key'  => 'author',
				'name' => __( 'Author', 'cortext' ),
				'type' => 'text',
			);
		}
		$schema[] = array(
			'key'  => 'date',
			'name' => __( 'Date', 'cortext' ),
			'type' => 'datetime',
		);
		$schema[] = array(
			'key'     => 'status',
			'name'    => __( 'Status', 'cortext' ),
			'type'    => 'select',
			'options' => self::status_options(),
		);
		foreach ( self::taxonomies( $post_type ) as $taxonomy ) {
			$schema[] = array(
				'key'  => 'tax:' . $taxonomy->name,
				'name' => (string) $taxonomy->labels->name,
				'type' => 'multiselect',
			);
		}
		$schema[] = array(
			'key'  => 'link',
			'name' => __( 'Link', 'cortext' ),
			'type' => 'url',
		);
		return $schema;
	}

	public function fetch( array $config, int $user_id, array $cursor ): array|WP_Error {
		// Pages go on from the last post seen rather than by number, so a
		// post trashed while the listing runs doesn't shift the next page
		// and make the sync miss one.
		$after = (int) ( $cursor['after'] ?? 0 );
		$where = static function ( string $where, \WP_Query $query ) use ( $after ): string {
			global $wpdb;
			return $query->get( 'cortext_after_id' ) ? $where . $wpdb->prepare( " AND {$wpdb->posts}.ID > %d", $after ) : $where;
		};
		add_filter( 'posts_where', $where, 10, 2 );
		$posts = get_posts(
			array(
				'post_type'        => (string) $config['post_type'],
				'post_status'      => self::STATUSES,
				'orderby'          => 'ID',
				'order'            => 'ASC',
				'posts_per_page'   => self::PER_PAGE,
				'cortext_after_id' => $after > 0,
				'suppress_filters' => false,
				'no_found_rows'    => true,
			)
		);
		remove_filter( 'posts_where', $where, 10 );
		update_object_term_cache( wp_list_pluck( $posts, 'ID' ), (string) $config['post_type'] );

		$rows = array();
		foreach ( $posts as $post ) {
			$rows[] = self::row( $post );
		}
		return array(
			'rows'     => $rows,
			'options'  => self::term_options( $rows ),
			'cursor'   => count( $posts ) < self::PER_PAGE ? null : array_merge( $cursor, array( 'after' => (int) end( $posts )->ID ) ),
			'complete' => true,
		);
	}

	/**
	 * A row from a post.
	 *
	 * @param WP_Post $post Post.
	 */
	public static function row( WP_Post $post ): array {
		$values = array(
			// Drafts have no GMT date until they're published.
			'date'   => (string) ( '0000-00-00 00:00:00' === $post->post_date_gmt
				? get_gmt_from_date( $post->post_date, 'c' )
				: get_post_time( 'c', true, $post ) ),
			'status' => $post->post_status,
			'link'   => (string) get_permalink( $post ),
		);
		if ( post_type_supports( $post->post_type, 'author' ) ) {
			$values['author'] = (string) get_the_author_meta( 'display_name', (int) $post->post_author );
		}
		foreach ( self::taxonomies( $post->post_type ) as $taxonomy ) {
			$terms                              = get_the_terms( $post, $taxonomy->name );
			$values[ 'tax:' . $taxonomy->name ] = is_array( $terms ) ? wp_list_pluck( $terms, 'name' ) : array();
		}

		return array(
			'id'          => (string) $post->ID,
			'title'       => $post->post_title,
			'values'      => $values,
			'edited_time' => (string) get_post_modified_time( 'c', true, $post ),
		);
	}

	/**
	 * The options rows' terms bring, by property key.
	 *
	 * @param array[] $rows Rows.
	 * @return array<string,array[]>
	 */
	public static function term_options( array $rows ): array {
		$options = array();
		foreach ( $rows as $row ) {
			foreach ( $row['values'] as $key => $value ) {
				if ( str_starts_with( $key, 'tax:' ) ) {
					foreach ( (array) $value as $name ) {
						$options[ $key ][] = array( 'value' => $name );
					}
				}
			}
		}
		return $options;
	}

	/**
	 * The taxonomies of a post type that have an admin screen.
	 *
	 * @param string $post_type Post type.
	 * @return \WP_Taxonomy[]
	 */
	private static function taxonomies( string $post_type ): array {
		return array_values(
			array_filter(
				get_object_taxonomies( $post_type, 'objects' ),
				static fn( $taxonomy ): bool => $taxonomy->show_ui
			)
		);
	}

	/**
	 * The statuses a row can show, stored as their slugs and shown with
	 * their names.
	 *
	 * @return array[]
	 */
	public static function status_options(): array {
		return array_map(
			static fn( string $status ): array => array(
				'value' => $status,
				'label' => self::status_label( $status ),
				'color' => self::STATUS_COLORS[ $status ],
			),
			self::STATUSES
		);
	}

	private static function status_label( string $status ): string {
		$object = get_post_status_object( $status );
		return null === $object ? $status : (string) $object->label;
	}
}
