<?php
/**
 * Mentions as Markdown links between files in a folder.
 *
 * A mention of another document is written as a link to that document's
 * file, relative to the file it's in (`[Dune](../Books/Dune.md)`), so it
 * works in any Markdown editor. Reading a file back, a link to a file of
 * the folder turns into a mention again.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Mention\Mention;
use Cortext\PostType\Document;

final class Links {

	/** Class the editor puts on mention links. */
	private const MENTION_CLASS = 'cortext-mention';

	/** Address a link to a document's file stands in for on the way to blocks. */
	public const PLACEHOLDER = 'https://cortext.invalid/mention/';

	/** Address a relative link stands in for, so URL cleaning keeps it. */
	private const RELATIVE = 'https://cortext.invalid/relative/';

	/** A mention, for `Blocks::same()` to compare by its document alone. */
	public const MENTION_LINK = '#<a\b[^>]*\bdata-crtxt-mention="(\d+)"[^>]*>.*?</a>#s';

	/**
	 * Links for the file at a path in a folder.
	 *
	 * @param FolderPaths $paths Paths of the folder's documents.
	 * @param string      $from  Path of the file the links are in.
	 * @param string      $was   Where that file was before it moved outside
	 *                           Cortext: its links still point from there.
	 */
	public function __construct( private FolderPaths $paths, private string $from, private string $was = '' ) {}

	/**
	 * The link to a document's file from this file, or null when it has no
	 * file, or won't once it follows its document to the trash.
	 *
	 * @param int $document_id Document ID.
	 */
	public function href( int $document_id ): ?string {
		if ( 'trash' === get_post_status( $document_id ) ) {
			return null;
		}
		$to = $this->paths->stored( $document_id );
		if ( '' === $to ) {
			// Not written yet, as early in a first export: give it the path
			// its file will have, so links don't depend on writing order.
			$post = get_post( $document_id );
			if ( ! $post instanceof \WP_Post || Document::POST_TYPE !== $post->post_type || 'auto-draft' === $post->post_status || ! Folder::can_read( $document_id ) ) {
				return null;
			}
			$to = $this->paths->path( $post );
			$this->paths->store( $document_id, $to );
		}
		return implode( '/', array_map( 'rawurlencode', explode( '/', self::relative( $this->from, $to ) ) ) );
	}

	/**
	 * The document a link from this file points at, or 0.
	 *
	 * @param string $href Link address.
	 */
	public function document( string $href ): int {
		if ( ! self::is_relative( $href ) ) {
			return 0;
		}
		$target = rawurldecode( (string) strtok( $href, '#?' ) );
		if ( ! str_ends_with( $target, '.md' ) ) {
			return 0;
		}
		// Files renamed or moved outside keep their links as they were, in
		// them and to them, until they're written again.
		$from  = array_unique( array_filter( array( $this->from, $this->was, ...$this->paths->former( $this->paths->document( $this->from ) ) ) ) );
		$paths = array_filter( array_map( static fn( string $file ): ?string => self::resolve( dirname( $file ), $target ), $from ) );
		foreach ( array( FolderPaths::META, FolderPaths::FORMER ) as $key ) {
			foreach ( $paths as $path ) {
				$id = $this->paths->document( $path, $key );
				if ( $id > 0 ) {
					return $id;
				}
			}
		}
		// Obsidian can also write them from the folder's root, or as just the
		// file name, the way wiki links are.
		$file = ltrim( $target, '/' );
		$id   = $this->wiki_file( $file );
		return $id > 0 ? $id : $this->wiki_file( $file, FolderPaths::FORMER );
	}

	/**
	 * The document a wiki link names, the way Markdown editors read it: a
	 * file name, or a path from the folder's root when it has a `/`, with
	 * letter case not counting. When several files share the name, the one
	 * next to this file wins; otherwise it finds nothing.
	 *
	 * @param string $target   Target as typed, without `#part` or `|text`.
	 * @param bool   $old_too Whether the name a file had before it was
	 *                        renamed outside counts, when nothing has it now.
	 */
	public function wiki( string $target, bool $old_too = true ): int {
		$typed = trim( (string) preg_replace( '/\.md$/i', '', trim( $target ) ) );
		// A title with characters files can't have is under its file name.
		foreach ( $old_too ? array( FolderPaths::META, FolderPaths::FORMER ) : array( FolderPaths::META ) as $key ) {
			foreach ( array_unique( array( $typed, self::file_path( $typed ) ) ) as $path ) {
				$id = $this->wiki_file( ltrim( $path, '/' ) . '.md', $key );
				if ( $id > 0 ) {
					return $id;
				}
			}
		}
		return 0;
	}

	/**
	 * The path a wiki link's target would have as a file, without `.md`.
	 *
	 * @param string $target Target as typed.
	 */
	public static function file_path( string $target ): string {
		return implode( '/', array_map( array( FolderPaths::class, 'file_name' ), array_filter( array_map( 'trim', explode( '/', $target ) ), static fn( string $part ): bool => ! in_array( $part, array( '', '.', '..' ), true ) ) ) );
	}

	/**
	 * The document a wiki link's file name or path finds.
	 *
	 * @param string $file File name, or a path when it has a `/`.
	 * @param string $key  Which paths to look at (see `FolderPaths::document()`).
	 */
	private function wiki_file( string $file, string $key = FolderPaths::META ): int {
		if ( '.md' === $file ) {
			return 0;
		}
		if ( str_contains( $file, '/' ) ) {
			return $this->paths->document( $file, $key );
		}
		$ids = $this->paths->named( $file, $key );
		if ( 1 === count( $ids ) ) {
			return $ids[0];
		}
		$here = FolderPaths::dir( $this->from );
		$near = $this->paths->document( ( '' === $here ? '' : $here . '/' ) . $file, $key );
		return in_array( $near, $ids, true ) ? $near : 0;
	}

	/**
	 * A wiki link as typed, or with its target changed to where its
	 * document is now when the typed one no longer finds it, as after a
	 * rename. Null when no wiki link can name it.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $typed       Link as typed, without the brackets.
	 */
	public function wiki_link( int $document_id, string $typed ): ?string {
		if ( ! preg_match( '/^([^|#]+)(.*)$/s', $typed, $parts ) ) {
			return null;
		}
		if ( $this->wiki( $parts[1], false ) === $document_id ) {
			return $typed;
		}
		$path = FolderPaths::stem( $this->paths->stored( $document_id ) );
		foreach ( array( basename( $path ), $path ) as $target ) {
			if ( ! preg_match( '/[\[\]|#]/', $target ) && $this->wiki( $target, false ) === $document_id ) {
				return $target . $parts[2];
			}
		}
		return null;
	}


	/**
	 * A Markdown link to a document's file from this file, or null when it
	 * has none.
	 *
	 * @param int $document_id Document ID.
	 */
	public function link( int $document_id ): ?string {
		$href = $this->href( $document_id );
		if ( null === $href ) {
			return null;
		}
		$text = str_replace( array( '\\', '[', ']' ), array( '\\\\', '\\[', '\\]' ), Names::title( $document_id ) );
		return '[' . $text . '](' . $href . ')';
	}

	/**
	 * The text and address of a Markdown link (`[Dune](Books/Dune.md)`)
	 * or a wiki link (`[[Dune]]`), or null for anything else.
	 *
	 * @param string $value Value.
	 * @return array{text:string,href:string}|null
	 */
	public static function parse_link( string $value ): ?array {
		$value = trim( $value );
		if ( preg_match( '/^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/', $value, $wiki ) ) {
			return array(
				'text' => trim( $wiki[1] ),
				'href' => '',
			);
		}
		if ( ! preg_match( '/^\[((?:[^\]\\\\]|\\\\.)*)\]\(<?([^)>]*)>?\)$/', $value, $match ) ) {
			return null;
		}
		return array(
			'text' => (string) preg_replace( '/\\\\(.)/', '$1', $match[1] ),
			'href' => trim( $match[2] ),
		);
	}

	/**
	 * Mention markup for a document, as the editor saves it.
	 *
	 * @param int    $document_id Document ID.
	 * @param string $inner       Link text, as HTML.
	 */
	public static function mention( int $document_id, string $inner ): string {
		return self::open_tag( $document_id ) . $inner . '</a>';
	}

	/**
	 * The document a link element mentions, or 0. The editor and the server
	 * write the attributes in different orders, and any other one, like an
	 * icon, comes from the document when the mention is shown.
	 *
	 * @param array<string,string> $attributes Link attributes.
	 */
	public static function mentioned( array $attributes ): int {
		$classes = preg_split( '/\s+/', $attributes['class'] ?? '' );
		$id      = $attributes[ Mention::ATTRIBUTE ] ?? '';
		return in_array( self::MENTION_CLASS, $classes, true ) && ctype_digit( $id ) ? (int) $id : 0;
	}


	/**
	 * HTML with links to files of the folder pointed at a placeholder
	 * address per document, which survives the URL cleaning blocks go
	 * through, unlike a relative path.
	 *
	 * @param string $html HTML rendered from Markdown.
	 */
	public function mark( string $html ): string {
		$processor = new \WP_HTML_Tag_Processor( $html );
		while ( $processor->next_tag( 'A' ) ) {
			$id = $this->document( (string) $processor->get_attribute( 'href' ) );
			if ( $id > 0 ) {
				$processor->set_attribute( 'href', self::PLACEHOLDER . $id );
			}
		}
		return $processor->get_updated_html();
	}

	/**
	 * The address of an image as its block has it. WordPress takes what's
	 * before a colon for a protocol, and drops it.
	 *
	 * @param string $url Address in the file.
	 */
	public static function stored( string $url ): string {
		return self::is_relative( $url ) ? str_replace( ':', '%3A', $url ) : $url;
	}

	/**
	 * HTML with the other relative addresses, of images and of files that
	 * aren't a document (yet), inside one that URL cleaning keeps. It would
	 * take `photo.png` for a site and make it `http://photo.png`.
	 *
	 * @param string $html HTML rendered from Markdown.
	 */
	public static function keep_relative( string $html ): string {
		$processor = new \WP_HTML_Tag_Processor( $html );
		while ( $processor->next_tag() ) {
			$name = 'A' === $processor->get_tag() ? 'href' : 'src';
			$url  = $processor->get_attribute( $name );
			if ( is_string( $url ) && self::is_relative( $url ) ) {
				$processor->set_attribute( $name, self::RELATIVE . rawurlencode( 'src' === $name ? self::stored( $url ) : $url ) );
			}
		}
		return $processor->get_updated_html();
	}

	/**
	 * Block markup with the placeholder links `mark()` made turned into
	 * mentions, and relative addresses as they were. `HtmlToBlocks` writes
	 * links as `<a href="…">`.
	 *
	 * @param string $html Serialized blocks.
	 */
	public static function mentions( string $html ): string {
		$html = (string) preg_replace_callback(
			'#<a href="' . preg_quote( self::PLACEHOLDER, '#' ) . '(\d+)">#',
			static fn( array $found ): string => self::open_tag( (int) $found[1] ),
			$html
		);
		return (string) preg_replace_callback(
			'#="' . preg_quote( self::RELATIVE, '#' ) . '([^"]*)"#',
			static fn( array $found ): string => '="' . esc_attr( rawurldecode( $found[1] ) ) . '"',
			$html
		);
	}

	/**
	 * Whether an address is relative: no scheme, not from the root, not
	 * only a fragment or query.
	 *
	 * @param string $href Address.
	 */
	private static function is_relative( string $href ): bool {
		return '' !== $href && ! preg_match( '#^(?:[a-z][a-z0-9+.-]*:|/|\#|\?)#i', $href );
	}

	/**
	 * The opening tag of a mention, as the editor saves it.
	 *
	 * @param int $document_id Document ID.
	 */
	private static function open_tag( int $document_id ): string {
		return '<a class="' . self::MENTION_CLASS . '" ' . Mention::ATTRIBUTE . '="' . $document_id . '" href="' . esc_url( (string) get_permalink( $document_id ) ) . '">';
	}

	/**
	 * A path relative to the folder of another one.
	 *
	 * @param string $from File the link is in.
	 * @param string $to   File the link points at.
	 */
	public static function relative( string $from, string $to ): string {
		$from_parts = array_values( array_filter( explode( '/', dirname( $from ) ), static fn( string $part ): bool => '' !== $part && '.' !== $part ) );
		$to_parts   = explode( '/', $to );
		$shared     = 0;
		$limit      = min( count( $from_parts ), count( $to_parts ) - 1 );
		while ( $shared < $limit && $from_parts[ $shared ] === $to_parts[ $shared ] ) {
			++$shared;
		}
		$from_parts = array_slice( $from_parts, $shared );
		$to_parts   = array_slice( $to_parts, $shared );
		return str_repeat( '../', count( $from_parts ) ) . implode( '/', $to_parts );
	}

	/**
	 * A relative path resolved against a folder, or null when it leaves
	 * the root.
	 *
	 * @param string $dir  Folder, relative to the root.
	 * @param string $path Relative path.
	 */
	public static function resolve( string $dir, string $path ): ?string {
		$parts = array();
		foreach ( explode( '/', ( '.' === $dir ? '' : $dir . '/' ) . $path ) as $part ) {
			if ( '' === $part || '.' === $part ) {
				continue;
			}
			if ( '..' === $part ) {
				if ( array() === $parts ) {
					return null;
				}
				array_pop( $parts );
				continue;
			}
			$parts[] = $part;
		}
		return implode( '/', $parts );
	}
}
