<?php
/**
 * The people a document can mention.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Mention;

defined( 'ABSPATH' ) || exit;

use Cortext\Admin\Screen;
use WP_User;
use WP_User_Query;

/**
 * Workspace members are the users who can open Cortext. Only the fields a
 * mention shows leave this class: never the login or the email.
 */
final class People {

	public const MEMBER_CAPABILITY = Screen::CAPABILITY;

	private const AVATAR_SIZE = 48;

	// Some members can't read the document, so look at more candidates than
	// the page needs before filtering, and page through them when a whole
	// page gets filtered out. The page cap bounds the work per keystroke.
	private const CANDIDATE_FACTOR    = 4;
	private const MAX_CANDIDATE_PAGES = 5;

	/**
	 * Members whose name matches `$search` and who can read `$document_id`.
	 *
	 * @param string $search      Name fragment; empty lists everyone.
	 * @param int    $document_id Document the mention goes in.
	 * @param int    $limit       Most people to return.
	 * @return array<int,array{id:int,name:string,avatar:string}>
	 */
	public function search( string $search, int $document_id, int $limit ): array {
		return array_map(
			array( self::class, 'format' ),
			$this->page( $search, $document_id, $limit )['users']
		);
	}

	/**
	 * One page of the members whose name matches `$search` and who have
	 * `$capability` on `$document_id`. The page can come short, or empty,
	 * with more people after it: `next` says where to go on.
	 *
	 * @param string $search      Name fragment; empty lists everyone.
	 * @param int    $document_id Document.
	 * @param int    $limit       Most people to return.
	 * @param int    $offset      `next` of the previous page.
	 * @param string $capability  What they can do with the document.
	 * @return array{users:WP_User[],next:?int}
	 */
	public function page( string $search, int $document_id, int $limit, int $offset = 0, string $capability = 'read_post' ): array {
		$args = array(
			'capability'  => self::MEMBER_CAPABILITY,
			'number'      => $limit * self::CANDIDATE_FACTOR,
			// ID breaks ties so pages never skip or repeat people.
			'orderby'     => array(
				'display_name' => 'ASC',
				'ID'           => 'ASC',
			),
			'count_total' => false,
		);

		$search = trim( $search );
		if ( '' !== $search ) {
			$args['search']         = '*' . $search . '*';
			$args['search_columns'] = array( 'display_name' );
		}

		$users = array();
		for ( $page = 1; $page <= self::MAX_CANDIDATE_PAGES; $page++ ) {
			$args['offset'] = $offset;
			$candidates     = ( new WP_User_Query( $args ) )->get_results();
			$is_last        = count( $candidates ) < $args['number'];
			$end            = $offset + count( $candidates );
			foreach ( $candidates as $user ) {
				++$offset;
				if ( ! $user instanceof WP_User || ! user_can( $user, $capability, $document_id ) ) {
					continue;
				}
				$users[] = $user;
				if ( count( $users ) >= $limit ) {
					return array(
						'users' => $users,
						'next'  => $is_last && $offset === $end ? null : $offset,
					);
				}
			}
			if ( $is_last ) {
				return array(
					'users' => $users,
					'next'  => null,
				);
			}
		}

		return array(
			'users' => $users,
			'next'  => $offset,
		);
	}

	/**
	 * Members with the given ids, in the order asked. Ids that aren't members
	 * are left out.
	 *
	 * @param int[] $ids User ids.
	 * @return array<int,array{id:int,name:string,avatar:string}>
	 */
	public function find( array $ids ): array {
		cache_users( $ids );

		$people = array();
		foreach ( $ids as $id ) {
			$user = get_userdata( $id );
			if ( $user instanceof WP_User && user_can( $user, self::MEMBER_CAPABILITY ) ) {
				$people[] = self::format( $user );
			}
		}
		return $people;
	}

	/**
	 * Whether someone can be on a document: a workspace member who can open
	 * it. While a document is being created there is nothing to open yet,
	 * so membership is enough.
	 *
	 * @param WP_User $user        User.
	 * @param int     $document_id Document, or 0 while it's being created.
	 */
	public static function can_open( WP_User $user, int $document_id ): bool {
		return user_can( $user, self::MEMBER_CAPABILITY )
			&& ( $document_id < 1 || user_can( $user, 'read_post', $document_id ) );
	}

	/**
	 * The fields a mention shows.
	 *
	 * @param WP_User $user User to show.
	 * @return array{id:int,name:string,avatar:string}
	 */
	public static function format( WP_User $user ): array {
		return array(
			'id'     => (int) $user->ID,
			'name'   => (string) $user->display_name,
			'avatar' => self::avatar_url( (int) $user->ID ),
		);
	}

	public static function avatar_url( int $user_id ): string {
		if ( ! get_option( 'show_avatars' ) ) {
			return '';
		}
		return (string) get_avatar_url( $user_id, array( 'size' => self::AVATAR_SIZE ) );
	}
}
