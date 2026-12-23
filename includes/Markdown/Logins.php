<?php
/**
 * People in the folder's files, by login.
 *
 * A user's number is someone else's on another computer, so a person
 * property, a mention and an author have the login instead. One nobody here
 * has stays as it was typed: a property's in `LEFT`, a mention's as
 * `missing-<login>` in the text. Files from before have numbers; one only
 * counts where the document already has that very person.
 *
 * WordPress doesn't change logins, but plugins do, straight in the database,
 * so the ones in files are remembered and compared. Someone deleted keeps
 * the last one they had.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Mention\Mention;
use Cortext\Mention\People;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\PostType\Template;

final class Logins {

	/** Option with the logins of the people in files, by user ID, the last one they had at the end. */
	private const OPTION = 'cortext_markdown_folder_logins';

	/** Meta with what a file has in its person properties that's nobody the document can have, by `field-<id>`. */
	public const LEFT = '_cortext_file_people';

	/** Goes before a login that's a number, which would read as a user's. */
	private const NUMBER = 'login:';

	/** Goes before what a mention has in its file when that's nobody here. */
	private const NOBODY = 'missing-';

	/** Who a mention is of, in markup or among a block's settings. */
	private const MENTIONED = '/(' . Mention::PERSON_ATTRIBUTE . '=)("|\\\\u0022)([^"\\\\<>]+)\2/';

	/**
	 * People mentioned in the text of the document being read or written.
	 *
	 * @var int[]
	 */
	private static array $here = array();

	/**
	 * Mentions of nobody in it, as its file has them.
	 *
	 * @var string[]
	 */
	private static array $nobody = array();

	/**
	 * What a file calls someone, or null for someone deleted who never was
	 * in one.
	 *
	 * @param int $id User ID.
	 */
	public static function of( int $id ): ?string {
		$login = self::login( $id );
		return null !== $login && ctype_digit( $login ) ? self::NUMBER . $login : $login;
	}

	/**
	 * Someone's login, or the last one they had.
	 *
	 * @param int $id User ID.
	 */
	public static function login( int $id ): ?string {
		self::remember( $id );
		$known = self::known( $id );
		return array() === $known ? null : end( $known );
	}

	/**
	 * The first login someone is known to have had: a new one isn't an edit
	 * of their documents.
	 *
	 * @param \WP_User $user User.
	 */
	public static function steady( \WP_User $user ): string {
		return self::known( (int) $user->ID )[0] ?? $user->user_login;
	}

	/**
	 * The logins someone is known to have had.
	 *
	 * @param int $id User ID.
	 * @return string[]
	 */
	private static function known( int $id ): array {
		return array_map( 'strval', (array) ( ( (array) get_option( self::OPTION, array() ) )[ $id ] ?? array() ) );
	}

	/**
	 * Remembers someone's login.
	 *
	 * @param int $id User ID.
	 */
	private static function remember( int $id ): void {
		$user  = get_userdata( $id );
		$known = self::known( $id );
		if ( $user && end( $known ) !== $user->user_login ) {
			update_option( self::OPTION, array( $id => array( ...$known, $user->user_login ) ) + (array) get_option( self::OPTION, array() ), false );
		}
	}

	/**
	 * Remembers the login of someone about to be deleted. Their documents
	 * may get another author.
	 *
	 * @param int $id User ID.
	 */
	public static function forget( $id ): void {
		self::remember( (int) $id );
		Folder::mark( self::documents( (int) $id ) );
	}

	/** Has the documents of whoever got another login written again. */
	public static function check(): void {
		foreach ( array_keys( (array) get_option( self::OPTION, array() ) ) as $id ) {
			$known = self::known( (int) $id );
			self::remember( (int) $id );
			if ( self::known( (int) $id ) !== $known ) {
				Folder::mark( self::documents( (int) $id ) );
				Folder::mark_templates();
			}
		}
	}

	/**
	 * The documents with someone in a property or a mention, or by them. Or
	 * the ones with anyone but an author, for a folder from before.
	 *
	 * @param int $id User ID, or 0 for anyone.
	 * @return int[]
	 */
	public static function documents( int $id = 0 ): array {
		global $wpdb;
		$quotes = $id > 0 ? array( '"' . $id . '"', '\u0022' . $id . '\u0022' ) : array( '', '' );
		$likes  = array_map( static fn( string $one ): string => '%' . $wpdb->esc_like( Mention::PERSON_ATTRIBUTE . '=' . $one ) . '%', $quotes );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Once for each change.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type = %s AND post_status <> 'trash' AND ( ( post_author = %d AND %d > 0 ) OR post_content LIKE %s OR post_content LIKE %s OR ID IN ( SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key IN ( SELECT CONCAT( 'field-', post_id ) FROM {$wpdb->postmeta} WHERE meta_key = 'type' AND meta_value = 'person' ) AND ( %d = 0 OR meta_value = %s ) ) )", Document::POST_TYPE, $id, $id, $likes[0], $likes[1], $id, (string) $id ) ) );
	}

	/**
	 * Whether two logins are the same one. WordPress looks them up without
	 * accents or anything else it wouldn't take, which can find someone else.
	 *
	 * @param string $a Login.
	 * @param string $b Login.
	 */
	private static function is_same( string $a, string $b ): bool {
		return mb_strtolower( trim( $a ) ) === mb_strtolower( trim( $b ) );
	}

	/**
	 * Who a file names, or 0. Only by login, never by name or email.
	 *
	 * @param string $entry Login, or a number in a file from before.
	 * @param int[]  $here  People the document has there: a number is one of
	 *                      them or nobody. One of them deleted since comes
	 *                      before whoever has their login now.
	 */
	public static function find( string $entry, array $here ): int {
		$entry = trim( $entry );
		if ( ctype_digit( $entry ) ) {
			return in_array( (int) $entry, $here, true ) ? (int) $entry : 0;
		}
		return self::with_login( (string) preg_replace( '/^' . self::NUMBER . '(?=\d+$)/', '', $entry ), $here );
	}

	/**
	 * Who has a login, or 0.
	 *
	 * @param string $login Login.
	 * @param int[]  $here  See `find()`.
	 */
	public static function with_login( string $login, array $here ): int {
		if ( '' === trim( $login ) ) {
			return 0;
		}
		foreach ( $here as $id ) {
			if ( self::is_same( (string) self::login( $id ), $login ) ) {
				return $id;
			}
		}
		$user = get_user_by( 'login', trim( $login ) );
		if ( $user && self::is_same( $user->user_login, $login ) ) {
			return (int) $user->ID;
		}
		foreach ( $here as $id ) {
			foreach ( self::known( $id ) as $former ) {
				if ( self::is_same( $former, $login ) ) {
					return $id;
				}
			}
		}
		return 0;
	}

	/**
	 * Whether a file names someone in a way it no longer should: by number,
	 * or by a login they had.
	 *
	 * @param string $entry Entry.
	 * @param int[]  $here  See `find()`.
	 */
	public static function is_old( string $entry, array $here ): bool {
		$id = self::find( $entry, $here );
		return $id > 0 && ! self::is_same( (string) self::of( $id ), $entry );
	}

	/**
	 * Whether a login is one somebody had and doesn't have now.
	 *
	 * @param string $login Login.
	 * @param int[]  $here  See `find()`.
	 */
	public static function is_former( string $login, array $here ): bool {
		$id = self::with_login( $login, $here );
		return $id > 0 && ! self::is_same( (string) self::login( $id ), $login );
	}

	/**
	 * Whether Markdown has a mention like that.
	 *
	 * @param string $markdown Markdown.
	 */
	public static function has_old_mention( string $markdown ): bool {
		preg_match_all( self::MENTIONED, $markdown, $found );
		return array() !== array_filter( $found[3], static fn( string $entry ): bool => ! in_array( $entry, self::$nobody, true ) && self::is_old( self::decode( $entry ), self::$here ) );
	}

	/**
	 * Says which document or template is being read or written, so its
	 * mentions stay of who they are.
	 *
	 * @param int $id Its ID, or 0 for a new one.
	 */
	public static function about( int $id ): void {
		preg_match_all( self::MENTIONED, $id > 0 ? (string) get_post_field( 'post_content', $id, 'raw' ) : '', $found );
		$all          = array_unique( $found[3] );
		self::$here   = array_map( 'intval', array_values( array_filter( $all, 'ctype_digit' ) ) );
		self::$nobody = array();
		foreach ( $all as $one ) {
			if ( str_starts_with( $one, self::NOBODY ) ) {
				self::$nobody[] = substr( $one, strlen( self::NOBODY ) );
			}
		}
	}

	/**
	 * Markup with the people it mentions by login.
	 *
	 * @param string $markup Serialized blocks.
	 */
	public static function out( string $markup ): string {
		return self::mentions(
			$markup,
			static function ( string $who ): string {
				if ( str_starts_with( $who, self::NOBODY ) ) {
					return substr( $who, strlen( self::NOBODY ) );
				}
				return ctype_digit( $who ) ? esc_attr( self::of( (int) $who ) ?? self::NOBODY . $who ) : $who;
			}
		);
	}

	/**
	 * Markup with the people it mentions by number again. A mention of
	 * nobody here says so, so nothing takes it for someone's.
	 *
	 * @param string $markup Serialized blocks, from a file.
	 */
	public static function in( string $markup ): string {
		return self::mentions(
			$markup,
			static function ( string $who ): string {
				$id = ctype_digit( $who ) && in_array( $who, self::$nobody, true ) ? 0 : self::find( self::decode( $who ), self::$here );
				return $id > 0 ? (string) $id : self::NOBODY . $who;
			}
		);
	}

	/**
	 * Markup with something else for each person it mentions.
	 *
	 * @param string                  $markup Serialized blocks.
	 * @param callable(string):string $swap   Gives it.
	 */
	private static function mentions( string $markup, callable $swap ): string {
		if ( ! str_contains( $markup, Mention::PERSON_ATTRIBUTE ) ) {
			return $markup;
		}
		return (string) preg_replace_callback( self::MENTIONED, static fn( array $found ): string => $found[1] . $found[2] . $swap( $found[3] ) . $found[2], $markup );
	}

	/**
	 * An attribute's value as text.
	 *
	 * @param string $value Value.
	 */
	private static function decode( string $value ): string {
		return html_entity_decode( $value, ENT_QUOTES, 'UTF-8' );
	}

	/**
	 * What a document or template keeps of its file's person properties.
	 *
	 * @param int $id Its ID.
	 * @return array<string,string[]> By `field-<id>`.
	 */
	public static function left( int $id ): array {
		return $id > 0 ? array_filter( (array) get_post_meta( $id, self::LEFT, true ), 'is_array' ) : array();
	}

	/**
	 * Notes it, for the properties its file was read for.
	 *
	 * @param int                    $id   Document or template ID.
	 * @param array<string,string[]> $left Entries, by `field-<id>`.
	 */
	public static function keep( int $id, array $left ): void {
		$left = array_filter( $left + self::left( $id ) );
		if ( array() === $left ) {
			delete_post_meta( $id, self::LEFT );
		} else {
			update_post_meta( $id, self::LEFT, wp_slash( $left ) );
		}
	}

	/**
	 * Whether a document can have someone.
	 *
	 * @param int $user_id     User ID.
	 * @param int $document_id Document ID, or 0 for a template.
	 */
	public static function can_be_on( int $user_id, int $document_id ): bool {
		$user = get_userdata( $user_id );
		return false !== $user && People::can_open( $user, $document_id );
	}

	/**
	 * The documents and templates that name someone who's here now and
	 * wasn't, as `people:<id>`. See `FolderSync::attachment_changed()`.
	 *
	 * @return string[]
	 */
	public static function news(): array {
		global $wpdb;
		$news = array();
		$like = '%' . $wpdb->esc_like( Mention::PERSON_ATTRIBUTE . '=' ) . '%' . $wpdb->esc_like( self::NOBODY ) . '%';
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Few documents name people who aren't here.
		foreach ( $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type IN ( %s, %s ) AND post_status <> 'trash' AND ( post_content LIKE %s OR ID IN ( SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s ) ) ORDER BY ID", Document::POST_TYPE, Template::POST_TYPE, $like, self::LEFT ) ) as $id ) {
			if ( self::names_someone_new( (int) $id ) ) {
				$news[] = 'people:' . $id;
			}
		}
		return $news;
	}

	/**
	 * Whether a document or template has someone in its file that it can
	 * have now.
	 *
	 * @param int $id Its ID.
	 */
	private static function names_someone_new( int $id ): bool {
		self::about( $id );
		foreach ( self::$nobody as $entry ) {
			if ( self::find( self::decode( $entry ), array() ) > 0 ) {
				return true;
			}
		}
		$is_document = Document::POST_TYPE === get_post_type( $id );
		$values      = $is_document ? array() : (array) get_post_meta( $id, Template::META_FIELD_VALUES, true );
		foreach ( self::left( $id ) as $key => $entries ) {
			$has = array_filter( $is_document ? get_post_meta( $id, $key, false ) : (array) ( $values[ $key ] ?? array() ) );
			if ( array() !== $has && Field::person_is_single( (int) substr( $key, strlen( 'field-' ) ) ) ) {
				continue;
			}
			foreach ( $entries as $entry ) {
				$user = self::find( (string) $entry, array() );
				if ( $user > 0 && self::can_be_on( $user, $is_document ? $id : 0 ) ) {
					return true;
				}
			}
		}
		return false;
	}
}
