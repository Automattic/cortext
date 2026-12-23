<?php
/**
 * Keeps each person's favorites and home through a rebuild.
 *
 * They aren't in the files: they're somebody's, not the documents'. They
 * name documents by ID, and a rebuild gives those new ones, so they're noted
 * by UUID before and written back after.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Sync\Identity;

final class FolderPeople {

	/** Option holding them during a rebuild, by person. */
	private const OPTION = 'cortext_markdown_folder_people';

	private const FAVORITES = 'cortext_favorites';
	private const HOME      = 'cortext_workspace_home';

	/** Notes everyone's favorites and home, unless a rebuild cut short did. */
	public static function remember(): void {
		if ( false !== get_option( self::OPTION ) ) {
			return;
		}
		$people = array();
		foreach ( array( self::FAVORITES, self::HOME ) as $key ) {
			foreach ( get_users(
				array(
					'meta_key' => $key, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key -- Few people, once.
					'fields'   => 'ids',
				)
			) as $user_id ) {
				$ids                              = array_filter( array_map( array( self::class, 'id' ), (array) get_user_meta( (int) $user_id, $key, true ) ) );
				$people[ (int) $user_id ][ $key ] = array_values( array_filter( array_map( static fn( int $id ): ?string => ( new Identity() )->ensure_post_uuid( $id ), $ids ) ) );
			}
		}
		update_option( self::OPTION, $people, false );
	}

	/** Writes them back, with what was added meanwhile. */
	public static function bring_back(): void {
		$people = get_option( self::OPTION );
		if ( ! is_array( $people ) ) {
			return;
		}
		foreach ( $people as $user_id => $lists ) {
			$favorites = array_values( array_filter( array_map( array( References::class, 'post' ), $lists[ self::FAVORITES ] ?? array() ) ) );
			$added     = array_filter( array_map( array( self::class, 'id' ), (array) get_user_meta( $user_id, self::FAVORITES, true ) ), static fn( int $id ): bool => null !== get_post( $id ) );
			if ( isset( $lists[ self::FAVORITES ] ) ) {
				update_user_meta( $user_id, self::FAVORITES, array_values( array_unique( array_merge( $favorites, $added ) ) ) );
			}
			$home  = References::post( $lists[ self::HOME ][0] ?? '' );
			$is_id = self::id( get_user_meta( $user_id, self::HOME, true ) );
			if ( $home > 0 && ( 0 === $is_id || null === get_post( $is_id ) ) ) {
				update_user_meta( $user_id, self::HOME, $home );
			}
		}
		delete_option( self::OPTION );
	}

	/**
	 * The document ID in a stored entry, which older versions wrote as
	 * `kind:id` or an array with `id`.
	 *
	 * @param mixed $entry Entry.
	 */
	private static function id( $entry ): int {
		$entry = is_array( $entry ) ? ( $entry['id'] ?? 0 ) : $entry;
		return is_scalar( $entry ) ? (int) preg_replace( '/^\w+:/', '', (string) $entry ) : 0;
	}
}
