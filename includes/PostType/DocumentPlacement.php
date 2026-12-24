<?php
/**
 * Where a document lives: in the page tree, or only in the collections whose
 * traits it carries.
 *
 * Place and traits are independent. A page lives in the tree with or without
 * traits; a document outside the tree (shown as a row in its collections'
 * tables) carries at least one. Only documents outside the tree have
 * `_cortext_outside_tree`, so anything without it, collections included, is
 * in the tree.
 *
 * A document outside the tree has no parent, but it can be one: pages sit under
 * a row through `post_parent`, outside the sidebar, which doesn't list rows.
 * Setting `cortext_in_tree` to true gives the document a place in the tree, and
 * setting it to false takes a page with traits out of it. Either way it keeps
 * its traits and the pages inside it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Migrations;
use Cortext\Notion\Importer;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;
use WP_Post;
use WP_Query;
use WP_REST_Request;

final class DocumentPlacement {

	/** Present only on documents that live outside the page tree. */
	public const OUTSIDE_TREE_META = '_cortext_outside_tree';

	/**
	 * Present on every top-level document of the page tree, in any status, so
	 * the sidebar finds them without reading every document. It may linger
	 * on a document that isn't top-level, so queries still check the parent and
	 * the place, but it must never be missing from one that is.
	 */
	public const TOP_LEVEL_META = '_cortext_top_level';

	/** Set on a `WP_Query` that asks for the top level of the page tree. */
	public const TOP_LEVEL_QUERY_VAR = 'cortext_top_level';

	/** REST field: whether the document lives in the page tree. */
	public const REST_FIELD = 'cortext_in_tree';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_rest_field' ) );
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $this, 'guard_rest_placement' ), 9, 2 );
		// REST skips `wp_after_insert_post` when it can't save the meta or the
		// terms, and by then the document is stored.
		add_action( 'save_post_' . Document::POST_TYPE, array( self::class, 'mark_top_level' ) );
		add_filter( 'posts_where', array( $this, 'limit_to_marked' ), 10, 2 );
		add_action( 'before_delete_post', array( $this, 'mark_orphaned_children' ), 10, 2 );
	}

	public function register_rest_field(): void {
		register_rest_field(
			Document::POST_TYPE,
			self::REST_FIELD,
			array(
				'get_callback'    => static fn( array $post ): bool => self::is_in_tree( (int) $post['id'] ),
				'update_callback' => static function ( bool $in_tree, \WP_Post $post ): void {
					if ( $in_tree ) {
						self::place_in_tree( (int) $post->ID );
					} elseif ( self::is_in_tree( (int) $post->ID ) ) {
						Importer::claim_page( (int) $post->ID );
						self::place_outside_tree( (int) $post->ID );
					}
				},
				'schema'          => array(
					'description' => __( 'Whether the document lives in the page tree. Sending true gives a document outside the tree a place in it; sending false takes a page with traits out of it.', 'cortext' ),
					'type'        => 'boolean',
					'context'     => array( 'view', 'edit' ),
				),
			)
		);
	}

	public static function is_in_tree( int $post_id ): bool {
		return '' === (string) get_post_meta( $post_id, self::OUTSIDE_TREE_META, true );
	}

	public static function place_outside_tree( int $post_id ): void {
		update_post_meta( $post_id, self::OUTSIDE_TREE_META, '1' );
		delete_post_meta( $post_id, self::TOP_LEVEL_META );
	}

	public static function place_in_tree( int $post_id ): void {
		delete_post_meta( $post_id, self::OUTSIDE_TREE_META );
		self::mark_top_level( $post_id );
	}

	/**
	 * Marks the documents that become top-level when their parent is deleted.
	 * WordPress gives them the parent's own parent straight in the database,
	 * without saving them.
	 *
	 * @param int     $post_id Post about to be deleted.
	 * @param WP_Post $post    Post object.
	 */
	public function mark_orphaned_children( int $post_id, WP_Post $post ): void {
		if ( Document::POST_TYPE !== $post->post_type || $post->post_parent > 0 ) {
			return;
		}

		// Read as `wp_delete_post()` does. With a list of statuses, SQLite goes
		// through every document instead of the children.
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$children = $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_parent = %d AND post_type = %s", $post_id, $post->post_type ) );
		foreach ( $children as $child_id ) {
			update_post_meta( (int) $child_id, self::TOP_LEVEL_META, '1' );
		}
	}

	/**
	 * Marks a document if it's top-level. One that moves under another keeps
	 * its mark: removing it could undo a move back to the top level made at the
	 * same time.
	 *
	 * @param int $post_id Document, just saved or placed in the tree.
	 */
	public static function mark_top_level( int $post_id ): void {
		if ( 0 === (int) get_post_field( 'post_parent', $post_id ) && self::is_in_tree( $post_id ) ) {
			update_post_meta( $post_id, self::TOP_LEVEL_META, '1' );
		}
	}

	/**
	 * `meta_query` clause that keeps only documents in the page tree.
	 *
	 * @return array<string,string>
	 */
	public static function in_tree_meta_clause(): array {
		return array(
			'key'     => self::OUTSIDE_TREE_META,
			'compare' => 'NOT EXISTS',
		);
	}

	/**
	 * Narrows a query for top-level documents to the marked ones, once every
	 * document that should have the mark does. It's a subquery because, joined
	 * like a `meta_query` clause, SQLite still reads every document first.
	 *
	 * @param string   $where SQL conditions.
	 * @param WP_Query $query Query they belong to.
	 */
	public function limit_to_marked( string $where, WP_Query $query ): string {
		if ( ! $query->get( self::TOP_LEVEL_QUERY_VAR ) || ! Migrations::has_top_level_marks() ) {
			return $where;
		}

		global $wpdb;
		return $where . $wpdb->prepare(
			" AND {$wpdb->posts}.ID IN ( SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s )",
			self::TOP_LEVEL_META
		);
	}

	/**
	 * `meta_query` clause that keeps only documents outside the page tree.
	 *
	 * @return array<string,string>
	 */
	public static function outside_tree_meta_clause(): array {
		return array(
			'key'     => self::OUTSIDE_TREE_META,
			'compare' => 'EXISTS',
		);
	}

	/**
	 * Keeps documents outside the tree without a parent: a new row can't be
	 * created under a page, and an existing one can only go under one when
	 * the same request places it in the tree. A document that leaves the tree
	 * loses its place in it.
	 *
	 * @param \stdClass|WP_Error $prepared_post Prepared post (or earlier error).
	 * @param WP_REST_Request    $request       REST request.
	 * @return \stdClass|WP_Error
	 */
	public function guard_rest_placement( $prepared_post, WP_REST_Request $request ) {
		if ( $prepared_post instanceof WP_Error ) {
			return $prepared_post;
		}

		$post_id = (int) ( $prepared_post->ID ?? 0 );
		// A new document outside the tree shows up only through its trait.
		if ( false === $request->get_param( self::REST_FIELD ) && $post_id < 1 && (int) $request->get_param( 'cortext_trait' ) < 1 ) {
			return self::needs_trait_error();
		}
		if ( false === $request->get_param( self::REST_FIELD ) && $post_id > 0 && self::is_in_tree( $post_id ) ) {
			$error = self::leave_tree_error( $post_id );
			if ( null !== $error ) {
				return $error;
			}
			// Outside the tree a document has no place in it.
			$prepared_post->post_parent = 0;
			$prepared_post->menu_order  = 0;
			return $prepared_post;
		}

		if ( empty( $prepared_post->post_parent ) ) {
			return $prepared_post;
		}

		$is_new_row = $post_id < 1 && (int) $request->get_param( 'cortext_trait' ) > 0;
		$stays_out  = $post_id > 0 && ! self::is_in_tree( $post_id ) && true !== $request->get_param( self::REST_FIELD );
		if ( $is_new_row || $stays_out ) {
			return self::parent_error();
		}

		return $prepared_post;
	}

	/**
	 * Why a document in the tree can't leave it, or null when it can: it
	 * needs a live trait to show up anywhere, from a collection that isn't
	 * inside it, or each would be reachable only through the other.
	 * Collections always live in the tree.
	 *
	 * @param int $post_id Document in the tree.
	 */
	private static function leave_tree_error( int $post_id ): ?WP_Error {
		if ( TraitTaxonomy::is_trait_id( $post_id ) ) {
			return new WP_Error(
				'cortext_leave_tree_collection',
				__( 'A collection always lives in the page tree.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$post        = get_post( $post_id );
		$collections = $post instanceof WP_Post ? ( new Documents() )->find_live_traits_for_document( $post ) : array();
		if ( array() === $collections ) {
			return self::needs_trait_error();
		}

		foreach ( $collections as $collection ) {
			if ( ! in_array( $post_id, get_post_ancestors( $collection ), true ) ) {
				return null;
			}
		}
		return new WP_Error(
			'cortext_leave_tree_holds_collection',
			__( 'This document can\'t live only in a collection that\'s inside it. Move the collection somewhere else first.', 'cortext' ),
			array( 'status' => 400 )
		);
	}

	private static function needs_trait_error(): WP_Error {
		return new WP_Error(
			'cortext_leave_tree_needs_trait',
			__( 'Give this document a trait first, so it has a collection to live in.', 'cortext' ),
			array( 'status' => 400 )
		);
	}

	public static function parent_error(): WP_Error {
		return new WP_Error(
			'cortext_parent_outside_tree',
			__( 'A document that lives only in collections can\'t go under a page.', 'cortext' ),
			array( 'status' => 400 )
		);
	}
}
