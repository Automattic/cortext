<?php
/**
 * People without an account in a person property.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\FieldValues;

defined( 'ABSPATH' ) || exit;

use Cortext\Capabilities;
use Cortext\Mention\People;
use WP_User;

/**
 * A person property keeps site users as user IDs in `field-<id>`, so
 * filters, sorting and the user cache read them like before. People who
 * have no account on the site (guests) live next to them in
 * `person-guests-<id>` as a JSON list of `{ name, email? }`. The key has no
 * `field-` prefix on purpose: everything that walks `field-*` keys treats
 * them as property values. Users show first, then guests, each list in its
 * own order.
 */
final class PersonGuests {

	private const PREFIX = 'person-guests-';

	/**
	 * Meta key holding a person field's guests.
	 *
	 * @param int $field_id Field post ID.
	 */
	public static function key( int $field_id ): string {
		return self::PREFIX . $field_id;
	}

	/**
	 * Field ID a guests meta key belongs to, or 0 for any other key.
	 *
	 * @param string $key Meta key.
	 */
	public static function field_id_for_key( string $key ): int {
		return 1 === preg_match( '/^' . self::PREFIX . '([1-9][0-9]*)$/', $key, $matches )
			? (int) $matches[1]
			: 0;
	}

	/**
	 * Cleans a guest list: each guest needs a name, and keeps an email only
	 * when it is a valid one.
	 *
	 * @param mixed $value JSON string or list of `{ name, email? }`.
	 * @return array<int,array{name:string,email?:string}>
	 */
	public static function parse( mixed $value ): array {
		if ( is_string( $value ) ) {
			$value = '' === $value ? array() : json_decode( $value, true );
		}
		if ( ! is_array( $value ) ) {
			return array();
		}

		$guests = array();
		foreach ( $value as $guest ) {
			if ( ! is_array( $guest ) ) {
				continue;
			}
			$name = sanitize_text_field( (string) ( $guest['name'] ?? '' ) );
			if ( '' === $name ) {
				continue;
			}
			$entry = array( 'name' => $name );
			$email = sanitize_email( (string) ( $guest['email'] ?? '' ) );
			if ( '' !== $email && is_email( $email ) ) {
				$entry['email'] = $email;
			}
			$guests[] = $entry;
		}
		return $guests;
	}

	/**
	 * Stored form of a guest list, '' when it is empty.
	 *
	 * @param mixed $value JSON string or list of `{ name, email? }`.
	 */
	public static function normalize( mixed $value ): string {
		$guests = self::parse( $value );
		return array() === $guests ? '' : (string) wp_json_encode( $guests, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
	}

	/**
	 * Guests stored on a row.
	 *
	 * @param int $row_id   Row post ID.
	 * @param int $field_id Person field post ID.
	 * @return array<int,array{name:string,email?:string}>
	 */
	public static function read( int $row_id, int $field_id ): array {
		return self::parse( get_post_meta( $row_id, self::key( $field_id ), true ) );
	}

	/**
	 * The workspace member a guest's email belongs to, when they can open
	 * the document.
	 *
	 * @param string $email       Email address.
	 * @param int    $document_id Document the person goes on.
	 */
	public static function member_for_email( string $email, int $document_id ): ?WP_User {
		$user = '' === $email ? false : get_user_by( 'email', $email );
		return $user instanceof WP_User && People::can_open( $user, $document_id ) ? $user : null;
	}

	/**
	 * The one workspace member with exactly this display name, when they can
	 * open the document. Nobody when no member or several have it, since a
	 * name alone can't tell them apart.
	 *
	 * @param string $name        Display name.
	 * @param int    $document_id Document the person goes on.
	 */
	public static function member_for_name( string $name, int $document_id ): ?WP_User {
		$name = trim( $name );
		if ( '' === $name ) {
			return null;
		}
		$members = array_values(
			array_filter(
				get_users(
					Capabilities::user_query_args( People::MEMBER_CAPABILITY ) + array(
						'search'         => $name,
						'search_columns' => array( 'display_name' ),
						'count_total'    => false,
					)
				),
				static fn( WP_User $user ): bool => 0 === strcasecmp( trim( $user->display_name ), $name )
			)
		);
		return 1 === count( $members ) && People::can_open( $members[0], $document_id ) ? $members[0] : null;
	}

	/**
	 * Splits guests into the users their emails belong to and the ones that
	 * stay guests. With `$by_name`, a guest without an email also matches
	 * the one member with their exact name; imports use it, since a guest
	 * someone types in stays a guest.
	 *
	 * @param array<int,array{name:string,email?:string}> $guests      Guests.
	 * @param int                                         $document_id Document the people go on.
	 * @param callable|null                               $by_name     Given a name and the document,
	 *                                                                 the member it matches, or null.
	 * @return array{users:int[],guests:array<int,array{name:string,email?:string}>}
	 */
	public static function match_users( array $guests, int $document_id, ?callable $by_name = null ): array {
		$users = array();
		$left  = array();
		foreach ( $guests as $guest ) {
			$email = $guest['email'] ?? '';
			$user  = '' === $email && null !== $by_name
				? $by_name( $guest['name'], $document_id )
				: self::member_for_email( $email, $document_id );
			if ( null === $user ) {
				$left[] = $guest;
			} else {
				$users[] = (int) $user->ID;
			}
		}
		return array(
			'users'  => $users,
			'guests' => $left,
		);
	}
}
