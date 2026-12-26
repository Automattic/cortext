<?php
/**
 * Each workspace member's notifications.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notifications;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Mention\People;
use WP_User;

/**
 * Every notification is its own user meta row, so two people mentioning the
 * same person at once add two rows instead of overwriting one list.
 *
 * Rows store ids only. The document title and the actor's name are looked up
 * when they are read, so they stay current, and a document the reader
 * can no longer open never shows up.
 */
final class Notifications {

	public const META_KEY = 'cortext_notification';

	public const TYPE_MENTION = 'mention';

	private const MAX_ITEMS = 100;

	private Documents $documents;

	public function __construct( ?Documents $documents = null ) {
		$this->documents = $documents ?? new Documents();
	}

	/**
	 * Adds a notification, then drops the oldest ones past the cap.
	 *
	 * @param int    $user_id     Who gets it.
	 * @param string $type        What happened.
	 * @param int    $document_id Where it happened.
	 * @param int    $actor_id    Who did it.
	 */
	public function add( int $user_id, string $type, int $document_id, int $actor_id ): void {
		add_user_meta(
			$user_id,
			self::META_KEY,
			array(
				'id'          => wp_generate_uuid4(),
				'type'        => $type,
				'document_id' => $document_id,
				'actor_id'    => $actor_id,
				'created'     => time(),
				'read'        => false,
			)
		);

		$stored = $this->stored( $user_id );
		foreach ( array_slice( $stored, self::MAX_ITEMS ) as $old ) {
			delete_user_meta( $user_id, self::META_KEY, $old );
		}
	}

	/**
	 * Whether the user already has an unread notification about a document.
	 * One from a deleted account doesn't count, since the list hides it.
	 *
	 * @param int    $user_id     Who would get it.
	 * @param string $type        What happened.
	 * @param int    $document_id Where it happened.
	 */
	public function has_unread( int $user_id, string $type, int $document_id ): bool {
		foreach ( $this->stored( $user_id ) as $item ) {
			if (
				! $item['read']
				&& $type === $item['type']
				&& $document_id === $item['document_id']
				&& get_userdata( $item['actor_id'] ) instanceof WP_User
			) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The notifications the current user can see, newest first.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	public function visible(): array {
		$items = array();
		foreach ( $this->openable( $this->stored( get_current_user_id() ) ) as $item ) {
			$items[] = $this->format( $item );
		}
		return $items;
	}

	public function unread_count(): int {
		return count( $this->openable_unread() );
	}

	/**
	 * Marks one of the current user's notifications read.
	 *
	 * @param string $id Notification id.
	 * @return bool False when the user has no notification with that id.
	 */
	public function mark_read( string $id ): bool {
		$user_id = get_current_user_id();
		foreach ( $this->stored( $user_id ) as $item ) {
			if ( $id !== $item['id'] ) {
				continue;
			}
			if ( ! $item['read'] ) {
				$this->store_read( $user_id, $item );
			}
			return true;
		}
		return false;
	}

	/**
	 * Marks read the notifications the current user can see. One whose
	 * document is archived stays unread for when it comes back.
	 */
	public function mark_all_read(): void {
		$user_id = get_current_user_id();
		foreach ( $this->openable_unread() as $item ) {
			unset( $item['target'] );
			$this->store_read( $user_id, $item );
		}
	}

	/**
	 * Swaps a stored row for its read version. Deleting by value only touches
	 * that row, so the other notifications are left alone.
	 *
	 * @param int                 $user_id User.
	 * @param array<string,mixed> $item    Stored notification.
	 */
	private function store_read( int $user_id, array $item ): void {
		if ( delete_user_meta( $user_id, self::META_KEY, $item ) ) {
			add_user_meta( $user_id, self::META_KEY, array_merge( $item, array( 'read' => true ) ) );
		}
	}

	/**
	 * The current user's unread notifications they can see.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	private function openable_unread(): array {
		return $this->openable( array_filter( $this->stored( get_current_user_id() ), static fn( $item ) => ! $item['read'] ) );
	}

	/**
	 * The notifications whose document and actor still exist and whose
	 * document the current user can still open, each with its document as
	 * `target`. Posts and users are loaded in one go, not one per item.
	 *
	 * @param array<int,array<string,mixed>> $items Stored notifications.
	 * @return array<int,array<string,mixed>>
	 */
	private function openable( array $items ): array {
		if ( ! $items ) {
			return array();
		}
		_prime_post_caches( array_unique( array_column( $items, 'document_id' ) ) );
		cache_users( array_unique( array_column( $items, 'actor_id' ) ) );

		$openable = array();
		foreach ( $items as $item ) {
			if ( ! current_user_can( 'read_post', $item['document_id'] ) || ! get_userdata( $item['actor_id'] ) instanceof WP_User ) {
				continue;
			}
			$target = $this->documents->format_target( $item['document_id'], array( 'require_edit' => false ) );
			if ( ! is_wp_error( $target ) ) {
				$openable[] = $item + array( 'target' => $target );
			}
		}
		return $openable;
	}

	/**
	 * The notification as the client sees it.
	 *
	 * @param array<string,mixed> $item Openable notification.
	 * @return array<string,mixed>
	 */
	private function format( array $item ): array {
		return array(
			'id'       => $item['id'],
			'type'     => $item['type'],
			'read'     => $item['read'],
			'created'  => gmdate( DATE_RFC3339, $item['created'] ),
			'actor'    => People::format( get_userdata( $item['actor_id'] ) ),
			'document' => array(
				'id'    => $item['document_id'],
				'title' => (string) ( $item['target']['title'] ?? '' ),
				'path'  => (string) ( $item['target']['path'] ?? '' ),
			),
		);
	}

	/**
	 * The user's stored notifications, newest first.
	 *
	 * @param int $user_id User.
	 * @return array<int,array{id:string,type:string,document_id:int,actor_id:int,created:int,read:bool}>
	 */
	private function stored( int $user_id ): array {
		$rows  = get_user_meta( $user_id, self::META_KEY, false );
		$items = array();
		foreach ( is_array( $rows ) ? $rows : array() as $row ) {
			if ( is_array( $row ) && isset( $row['id'], $row['type'], $row['document_id'], $row['actor_id'], $row['created'] ) ) {
				$items[] = array(
					'id'          => (string) $row['id'],
					'type'        => (string) $row['type'],
					'document_id' => (int) $row['document_id'],
					'actor_id'    => (int) $row['actor_id'],
					'created'     => (int) $row['created'],
					'read'        => ! empty( $row['read'] ),
				);
			}
		}
		// Rows come back oldest first. Reversing them before the stable sort
		// keeps notifications from the same second newest first too.
		$items = array_reverse( $items );
		usort( $items, static fn( $a, $b ) => $b['created'] <=> $a['created'] );
		return $items;
	}
}
