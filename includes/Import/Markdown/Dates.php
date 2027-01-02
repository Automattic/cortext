<?php
/**
 * When the front matter of a file says its document was created and last
 * edited.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import\Markdown;

defined( 'ABSPATH' ) || exit;

use DateTimeImmutable;
use DateTimeZone;

final class Dates {

	/**
	 * Names of each date, the one that counts first. Upper case, hyphens
	 * and underscores don't matter. They're the ones of Mem (`created_at`,
	 * `updated_at`), Joplin (`created`, `updated`), Obsidian's Linter plugin
	 * (`date created`, `date modified`) and its plugins that only keep dates
	 * (`created`, `updated`, `modified`), and of templates that bring notes
	 * from Evernote (`created-at`, `modified-at`). `date` alone may be the
	 * day of anything.
	 */
	private const CREATED = array( 'created', 'created at', 'date created' );
	private const EDITED  = array( 'updated', 'updated at', 'modified', 'modified at', 'date modified' );

	/** How Obsidian's Linter plugin writes dates unless it's told otherwise. */
	private const LINTER = 'l, F jS Y, g:i:s a';

	/**
	 * Takes the dates out of a file's entries. An entry stays when it says
	 * another date than the one that counts, or none that can be used.
	 * With only one of the two dates, that one is both, and a document isn't
	 * last edited before it's created.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 * @return array{created:?string,edited:?string,unused:string[],rest:array<string,mixed>} The dates in UTC, as the
	 *                                                                                        database has them, and
	 *                                                                                        names of entries that
	 *                                                                                        should be one and can't.
	 */
	public static function take( array $data ): array {
		// In a file Cortext wrote, any other name is someone's property, and
		// its date is in UTC.
		$is_ours = isset( $data['cortext_id'] );
		$zone    = $is_ours ? new DateTimeZone( 'UTC' ) : wp_timezone();
		$dates   = array(
			'created' => null,
			'edited'  => null,
		);
		$unused  = array();
		$rest    = $data;
		foreach ( $is_ours ? array( 'created' => array( 'created' ) ) : array( 'created' => self::CREATED, 'edited' => self::EDITED ) as $which => $names ) { // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
			foreach ( $names as $name ) {
				foreach ( $data as $entry => $value ) {
					$entry = (string) $entry;
					if ( strtolower( (string) preg_replace( '/[\s_-]+/', ' ', $entry ) ) !== $name || null === $value || '' === $value || array() === $value ) {
						continue;
					}
					$date = self::read( $value, $zone );
					if ( null === $date ) {
						$unused[] = $entry;
						continue;
					}
					$dates[ $which ] ??= $date;
					if ( $dates[ $which ] === $date ) {
						unset( $rest[ $entry ] );
					}
				}
			}
		}
		$dates['created'] ??= $dates['edited'];
		$dates['edited']    = null === $dates['created'] ? null : max( $dates['created'], (string) $dates['edited'] );
		return $dates + array(
			'unused' => $unused,
			'rest'   => $rest,
		);
	}

	/**
	 * A date in UTC, as the database has it, or null when it isn't one or a
	 * document can't have it: WordPress takes one with a date to come as
	 * waiting to be published. Without a time zone it's on the site's clock,
	 * and without a time it's when that day starts. The clock of whoever wrote
	 * it may be ahead of the site's, by less than a day: then it's now.
	 *
	 * @param mixed        $value Entry value.
	 * @param DateTimeZone $zone  Zone of dates that don't say theirs.
	 */
	private static function read( $value, DateTimeZone $zone ): ?string {
		if ( ! is_string( $value ) ) {
			return null;
		}
		$value = trim( $value );
		if ( preg_match( '/^([1-9]\d{3})-(\d{2})-(\d{2})(?:(?:T|\s+)(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?\s*(?:Z|[+-](?:0\d|1[0-4]):?[0-5]\d)?)?$/i', $value, $part ) ) {
			$date = checkdate( (int) $part[2], (int) $part[3], (int) $part[1] ) ? new DateTimeImmutable( $value, $zone ) : false;
		} else {
			$date = DateTimeImmutable::createFromFormat( '!' . self::LINTER, $value, $zone );
			// PHP moves a day that doesn't exist, or that wasn't that day of
			// the week, to one that does.
			$date = $date && 0 === strcasecmp( $date->format( self::LINTER ), $value ) ? $date : false;
		}
		if ( ! $date ) {
			return null;
		}
		$ahead = $date->getTimestamp() - time();
		if ( $ahead > 0 && ( $ahead >= DAY_IN_SECONDS || preg_match( '/:\d.*(?:Z|[+-]\d{2}:?\d{2})$/i', $value ) ) ) {
			return null;
		}
		return gmdate( 'Y-m-d H:i:s', min( $date->getTimestamp(), time() ) );
	}
}
