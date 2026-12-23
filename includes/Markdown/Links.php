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

	/** An address where block markup can have one of a file, and the size of an image after it. */
	private const PLACES = '/(\b(?:src|href|poster|data)="|"(?:url|src|href|mediaUrl|mediaLink|poster|image|icon)":"|\burl\()([^"()\s]+?)(?:#(\d+x\d+))?(?=["\)])/';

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
			$post = get_post( $document_id );
			if ( ! $post instanceof \WP_Post || Document::POST_TYPE !== $post->post_type || 'auto-draft' === $post->post_status || ! Folder::can_read( $document_id ) ) {
				return null;
			}
			$to = $this->paths->reserve( $post );
		}
		return $this->address( $to );
	}

	/**
	 * Images of the folder this file shows that the media library doesn't
	 * have yet, found while reading it.
	 *
	 * @var string[]
	 */
	public array $wanted = array();

	/**
	 * Addresses of images in this file that find none, found while reading
	 * it.
	 *
	 * @var string[]
	 */
	public array $missing = array();

	/**
	 * Whether images are only looked for where this file is now, to tell
	 * the addresses in it that still work.
	 *
	 * @var bool
	 */
	private bool $only_here = false;

	/** These links, for images only where this file is now. */
	public function here(): self {
		$here            = clone $this;
		$here->only_here = true;
		return $here;
	}

	/**
	 * The path of an image's file from this file, or null when it has none.
	 * The file is there by the time this answers.
	 *
	 * @param int $image_id Attachment ID.
	 */
	public function attachment_path( int $image_id ): ?string {
		$path = $image_id > 0 ? FolderFiles::path( $image_id ) : null;
		return null === $path ? null : self::relative( $this->from, $path );
	}

	/**
	 * The same, as an address in Markdown.
	 *
	 * @param int $image_id Attachment ID.
	 */
	public function attachment_href( int $image_id ): ?string {
		$path = $image_id > 0 ? FolderFiles::path( $image_id ) : null;
		return null === $path ? null : $this->address( $path );
	}

	/**
	 * The address, from this file, of a file of the folder.
	 *
	 * @param string $path Path in the folder.
	 */
	public function address( string $path ): string {
		return implode( '/', array_map( 'rawurlencode', explode( '/', self::relative( $this->from, $path ) ) ) );
	}

	/**
	 * The image an address in this file is of, or 0. One in the folder that
	 * the media library doesn't have goes in `$wanted`.
	 *
	 * @param string $src Address, relative to this file or, as Obsidian can
	 *                    also write it, to the folder.
	 */
	public function attachment( string $src ): int {
		if ( preg_match( '#^https?://#i', $src ) ) {
			return FolderFiles::of_url( $src );
		}
		if ( ! self::is_relative( $src ) ) {
			return 0;
		}
		$paths = $this->candidates( $src );
		foreach ( $paths as $path ) {
			$id = FolderFiles::at( $path );
			if ( $id > 0 && ( ! $this->only_here || Folder::exists( $path ) ) ) {
				return $id;
			}
			if ( FolderFiles::can_take( $path ) ) {
				$this->wanted[] = $path;
				return 0;
			}
		}
		if ( ! $this->only_here ) {
			foreach ( $paths as $path ) {
				$id = FolderFiles::at( $path, FolderFiles::FORMER );
				if ( $id > 0 ) {
					return $id;
				}
			}
		}
		$path = $this->only_here && array() !== $this->former() ? null : $this->file_named( rawurldecode( (string) strtok( $src, '#?' ) ) );
		if ( null !== $path ) {
			$id = FolderFiles::at( $path );
			if ( 0 === $id ) {
				$this->wanted[] = $path;
			}
			return $id;
		}
		if ( FolderFiles::has_file_name( (string) strtok( $src, '#?' ) ) ) {
			$this->missing[] = $src;
		}
		return 0;
	}

	/**
	 * The address, from this file, of the image an embed (`![[photo.png]]`)
	 * names, or null. As Obsidian does, it's looked for from the folder
	 * first, or from this file when it starts with a dot, and then anywhere.
	 *
	 * @param string $target Name or path, as typed.
	 */
	public function embedded( string $target ): ?string {
		$target = trim( (string) strtok( $target, '#' ) );
		if ( ! FolderFiles::has_file_name( $target ) ) {
			return null;
		}
		$path = self::resolve( str_starts_with( $target, '.' ) ? dirname( $this->from ) : '.', $target );
		if ( null === $path ) {
			return null;
		}
		$is_there = Folder::exists( $path ) && ( FolderFiles::at( $path ) > 0 || FolderFiles::can_take( $path ) );
		$path     = $is_there ? $path : $this->file_named( $target ) ?? $this->file_gone_from( $path );
		if ( null === $path ) {
			$this->missing[] = $target;
			return null;
		}
		return $this->address( $path );
	}

	/**
	 * The file an address or an embed in this file is of, when it isn't in
	 * Cortext because it's too large to copy, or null.
	 *
	 * @param string $target   Address, or an embed's name or path.
	 * @param bool   $is_embed Whether it's an embed's.
	 * @return array{path:string,size:int}|null
	 */
	public function large( string $target, bool $is_embed = false ): ?array {
		$probe         = clone $this;
		$probe->wanted = array();
		if ( $is_embed ? null !== $probe->embedded( $target ) : ( ! self::is_relative( $target ) || $probe->attachment( $target ) > 0 || array() !== $probe->wanted ) ) {
			return null;
		}
		$name = self::name( $target, $is_embed );
		foreach ( array_filter( array( ...$this->candidates( $target, $is_embed ), $this->is_by_name( $name, $is_embed ) ? FolderFiles::named( $name ) : null ) ) as $path ) {
			$size = FolderFiles::too_large( $path );
			if ( null !== $size ) {
				return array(
					'path' => $path,
					'size' => $size,
				);
			}
		}
		return null;
	}

	/**
	 * Whether an address or an embed in this file is of the file at a path,
	 * also when that one is gone.
	 *
	 * @param string $target   Address, or an embed's name or path.
	 * @param string $path     Path in the folder.
	 * @param bool   $is_embed Whether it's an embed's.
	 */
	public function leads_to( string $target, string $path, bool $is_embed ): bool {
		foreach ( $this->candidates( $target, $is_embed ) as $candidate ) {
			if ( $candidate === $path || Folder::exists( $candidate ) ) {
				return $candidate === $path;
			}
		}
		$name = self::name( $target, $is_embed );
		return $this->is_by_name( $name, $is_embed ) && str_ends_with( '/' . mb_strtolower( $path ), '/' . mb_strtolower( $name ) ) && in_array( FolderFiles::named( $name ), array( null, $path ), true );
	}

	/**
	 * The name or path in an address or an embed.
	 *
	 * @param string $target   Address, or an embed's name or path.
	 * @param bool   $is_embed Whether it's an embed's.
	 */
	private static function name( string $target, bool $is_embed ): string {
		return ltrim( $is_embed ? trim( (string) strtok( $target, '#' ) ) : rawurldecode( (string) strtok( $target, '#?' ) ), '/' );
	}

	/**
	 * Whether a file with that name anywhere in the folder will do.
	 *
	 * @param string $name     Name or path.
	 * @param bool   $is_embed Whether it's an embed's.
	 */
	private function is_by_name( string $name, bool $is_embed ): bool {
		return '' !== $name && ! str_starts_with( $name, '.' ) && ( $is_embed || ! $this->only_here || array() === $this->former() );
	}

	/**
	 * Where this file was before.
	 *
	 * @return string[]
	 */
	private function former(): array {
		return array_filter( array( $this->was, ...$this->paths->former( $this->paths->document( $this->from ) ) ) );
	}

	/**
	 * The paths an address or an embed in this file can mean, in order.
	 *
	 * @param string $target   Address, or an embed's name or path.
	 * @param bool   $is_embed Whether it's an embed's.
	 * @return string[]
	 */
	private function candidates( string $target, bool $is_embed = false ): array {
		if ( $is_embed ) {
			$target = trim( (string) strtok( $target, '#' ) );
			return array_filter( array( self::resolve( str_starts_with( $target, '.' ) ? dirname( $this->from ) : '.', $target ) ) );
		}
		$former = $this->former();
		$dirs   = array_map( 'dirname', $this->only_here ? array( $this->from ) : array( $this->from, ...$former ) );
		if ( ! $this->only_here || array() === $former ) {
			// After a move there's no telling a path from the folder from one
			// from where the file was.
			$dirs[] = '.';
		}
		$paths = array();
		// A front matter entry has the path as it is, `%` included.
		foreach ( array_unique( array( rawurldecode( (string) strtok( $target, '#?' ) ), $target ) ) as $one ) {
			foreach ( array_unique( $dirs ) as $dir ) {
				$paths[] = (string) self::resolve( $dir, $one );
			}
		}
		return array_values( array_unique( array_filter( $paths ) ) );
	}

	/**
	 * A Markdown link to a file from this one, or null when it has none.
	 *
	 * @param int $id Attachment ID.
	 */
	public function attachment_link( int $id ): ?string {
		$href = $this->attachment_href( $id );
		return null === $href ? null : '[' . self::text( rawurldecode( basename( $href ) ) ) . '](' . $href . ')';
	}

	/**
	 * The file an entry of a files property names, or 0: a Markdown link, a
	 * wiki link or a path.
	 *
	 * @param string $entry Entry.
	 */
	public function attachment_in( string $entry ): int {
		$entry = trim( $entry );
		$link  = self::parse_link( ltrim( $entry, '!' ) );
		if ( null === $link ) {
			return $this->attachment( $entry );
		}
		$href = '' === $link['href'] ? $this->embedded( $link['text'] ) : $link['href'];
		return null === $href ? 0 : $this->attachment( $href );
	}

	/**
	 * The path of the image with a name, or with a path that ends like that,
	 * wherever in the folder it is.
	 *
	 * @param string $target Name or path.
	 */
	private function file_named( string $target ): ?string {
		$target = ltrim( $target, '/' );
		$path   = '' === $target || str_starts_with( $target, '.' ) ? null : FolderFiles::named( $target );
		return null !== $path && ( FolderFiles::at( $path ) > 0 || FolderFiles::can_take( $path ) ) ? $path : null;
	}

	/**
	 * The path of the image that was at a path, or at one that ends like
	 * that, and was renamed or deleted since. A deleted one comes back.
	 *
	 * @param string $path Path in the folder.
	 */
	private function file_gone_from( string $path ): ?string {
		if ( $this->only_here ) {
			return null;
		}
		foreach ( array( false, true ) as $is_ending ) {
			foreach ( array( FolderFiles::PATH, FolderFiles::FORMER ) as $key ) {
				$id = FolderFiles::at( $path, $key, $is_ending );
				if ( $id > 0 ) {
					return FolderFiles::path( $id );
				}
			}
		}
		return null;
	}

	/**
	 * An embed as typed, with its target changed to where its image is now.
	 * Null when it's of another one.
	 *
	 * @param string $typed Embed as typed.
	 * @param int    $id    Attachment ID.
	 */
	public function embed_again( string $typed, int $id ): ?string {
		$address = preg_match( '/^(!?)\[\[([^|#\]]+)(.*)$/s', $typed, $parts ) ? $this->embedded( $parts[2] ) : null;
		if ( null === $address || $id <= 0 || $this->attachment( $address ) !== $id ) {
			return null;
		}
		$path = (string) FolderFiles::path( $id );
		foreach ( array( basename( $path ), $path ) as $target ) {
			if ( ! preg_match( '/[\[\]|#]/', $target ) && $this->here()->embedded( $target ) === $address ) {
				return $parts[1] . '[[' . $target . $parts[3];
			}
		}
		return null;
	}

	/**
	 * Whether an address that found no image does now.
	 *
	 * @param string $address Address, as `$missing` has it.
	 */
	public function finds_file( string $address ): bool {
		return $this->attachment( $address ) > 0 || array() !== $this->wanted || null !== $this->embedded( $address );
	}

	/**
	 * Serialized blocks with the addresses of images in uploads as paths
	 * from this file, and without their IDs. As they are when that wouldn't
	 * read back the same.
	 *
	 * @param string $markup Serialized blocks.
	 */
	public function files_out( string $markup ): string {
		$ids = array();
		$out = (string) preg_replace_callback(
			self::PLACES,
			function ( array $found ) use ( &$ids ): string {
				$path = $this->path_of( $found[2] );
				if ( null === $path ) {
					return $found[0];
				}
				$id         = FolderFiles::of_url( $found[2] );
				$ids[ $id ] = $id;
				return $found[1] . $path;
			},
			$markup
		);
		$out = self::each_size(
			$out,
			function ( string $address ) use ( &$ids ): string {
				$path = $this->path_of( $address );
				if ( null !== $path ) {
					$id         = FolderFiles::of_url( $address );
					$ids[ $id ] = $id;
				}
				return $path ?? $address;
			}
		);
		if ( array() === $ids ) {
			return $markup;
		}
		$any     = implode( '|', $ids );
		$without = (string) preg_replace( array( '/("(?:id|mediaId)":)(?:' . $any . ')(?=[,}])/', '/(?<=[\s"])wp-image-(?:' . $any . ')(?=[\s"])/' ), array( '$1"file"', 'wp-image-file' ), $out );
		// When an ID can't be told from the addresses, they still go as paths.
		foreach ( array( $without, $out ) as $one ) {
			if ( $this->files_in( $one ) === $markup ) {
				return $one;
			}
		}
		return $markup;
	}

	/**
	 * Serialized blocks with the images `files_out()` took out back in. An
	 * ID is of the file its block shows, if it shows one: a video can have
	 * subtitles too, and an image a link to another file.
	 *
	 * @param string $markup Serialized blocks from this file.
	 */
	public function files_in( string $markup ): string {
		$all   = array();
		$parts = preg_split( '/(?=<!-- wp:)/', $markup );
		$found = array();
		$shown = array();
		foreach ( $parts as $index => $part ) {
			$parts[ $index ] = (string) preg_replace_callback(
				self::PLACES,
				function ( array $address ) use ( $index, &$found, &$shown, &$all ): string {
					$id = preg_match( '#^https?:#', $address[2] ) ? 0 : $this->attachment( $address[2] );
					if ( 0 === $id ) {
						return $address[0];
					}
					$found[ $index ] ??= $id;
					if ( 'src="' === $address[1] ) {
						$shown[ $index ] ??= $id;
					}
					$all[ $id ] = $id;
					return $address[1] . self::url_of( $id, $address[3] ?? '' );
				},
				$part
			);
			$parts[ $index ] = self::each_size(
				$parts[ $index ],
				function ( string $address ) use ( &$all ): string {
					$id = self::is_relative( $address ) ? $this->attachment( $address ) : 0;
					if ( 0 === $id ) {
						return $address;
					}
					$all[ $id ] = $id;
					return self::url_of( $id, preg_match( '/#(\d+x\d+)$/', $address, $size ) ? $size[1] : '' );
				}
			);
		}
		$only = 1 === count( $all ) ? (int) reset( $all ) : 0;
		foreach ( $parts as $index => $part ) {
			$id = $shown[ $index ] ?? $found[ $index ] ?? $only;
			if ( $id > 0 ) {
				$parts[ $index ] = (string) preg_replace( array( '/("(?:id|mediaId)":)"file"/', '/\bwp-image-file\b/' ), array( '${1}' . $id, 'wp-image-' . $id ), $part );
			}
		}
		return implode( '', $parts );
	}

	/**
	 * The path, from this file, for the address of a file in uploads, with
	 * the size at the end when it's one of an image's. Null for any other.
	 *
	 * @param string $address Address.
	 */
	private function path_of( string $address ): ?string {
		$id   = FolderFiles::of_url( $address );
		$size = $id > 0 ? FolderFiles::size_of( $id, $address ) : null;
		$href = null === $size ? null : $this->attachment_href( $id );
		return null === $href ? null : $href . ( 'full' !== $size && preg_match( '/-(\d+x\d+)\.\w+$/', $address, $file ) ? '#' . $file[1] : '' );
	}

	/**
	 * The address of a file in uploads, or of one of an image's sizes when
	 * it has that one.
	 *
	 * @param int    $id   Attachment ID.
	 * @param string $size Width and height (`300x200`), or empty.
	 */
	private static function url_of( int $id, string $size ): string {
		$url   = FolderFiles::url( $id );
		$sized = (string) preg_replace( '/(?:-scaled)?(\.\w+)$/', '-' . $size . '$1', $url );
		return '' !== $size && null !== FolderFiles::size_of( $id, $sized ) ? $sized : $url;
	}

	/**
	 * Markup with something else for each address in a `srcset`.
	 *
	 * @param string                  $markup Markup.
	 * @param callable(string):string $swap   Gives it.
	 */
	private static function each_size( string $markup, callable $swap ): string {
		return (string) preg_replace_callback(
			'/(?<=\bsrcset=")[^"]+(?=")/',
			static fn( array $set ): string => (string) preg_replace_callback( '/(?<![^\s,])[^\s,]\S*[^\s,](?=,?(?:\s|$))/', static fn( array $one ): string => $swap( $one[0] ), $set[0] ),
			$markup
		);
	}

	/**
	 * Text with each address of a file in uploads as a link to it from this
	 * file (`[plan.pdf](../attachments/plan.pdf)`). One that wouldn't read
	 * back the same stays.
	 *
	 * @param string $text Text, or just an address.
	 */
	public function text_out( string $text ): string {
		return (string) preg_replace_callback(
			FolderFiles::ADDRESS,
			function ( array $found ): string {
				preg_match( '/^(.*?)([.,;:!?\]]*)$/s', $found[0], $parts );
				$cut  = strcspn( $parts[1], '?#' );
				$path = $this->path_of( substr( $parts[1], 0, $cut ) );
				$rest = substr( $parts[1], $cut );
				if ( null === $path || ( '' !== $rest && str_contains( $path, '#' ) ) ) {
					return $found[0];
				}
				$link = '[' . self::text( rawurldecode( basename( (string) strtok( $path, '#' ) ) ) ) . '](' . $path . $rest . ')';
				$back = $this->text_in( $link );
				// The app's port can be another one by now.
				$same = FolderFiles::upload( $back ) === FolderFiles::upload( $parts[1] ) && str_ends_with( $back, $rest );
				return $same ? $link . $parts[2] : $found[0];
			},
			$text
		);
	}

	/**
	 * Text with the links `text_out()` makes as addresses again. One with
	 * words of its own is what someone wrote.
	 *
	 * @param string $text Text from this file.
	 */
	public function text_in( string $text ): string {
		return (string) preg_replace_callback(
			'/\[((?:[^\[\]\\\\]|\\\\.)+)\]\(([^()\s]+)\)/',
			fn( array $link ): string => FolderFiles::has_file_name( $link[1] ) ? $this->address_in( $link[2] ) ?? $link[0] : $link[0],
			$text
		);
	}

	/**
	 * The address in uploads of the file one in this file leads to, or null.
	 *
	 * @param string $href Address from this file.
	 */
	public function address_in( string $href ): ?string {
		$id = self::is_relative( $href ) ? $this->attachment( $href ) : 0;
		if ( 0 === $id ) {
			return null;
		}
		$rest = substr( $href, strcspn( $href, '?#' ) );
		return preg_match( '/^#(\d+x\d+)$/', $rest, $size ) ? self::url_of( $id, $size[1] ) : self::url_of( $id, '' ) . $rest;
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
		return '[' . self::text( Names::title( $document_id ) ) . '](' . $href . ')';
	}

	/**
	 * Text for a link in front matter.
	 *
	 * @param string $text Text.
	 */
	private static function text( string $text ): string {
		return str_replace( array( '\\', '[', ']' ), array( '\\\\', '\\[', '\\]' ), $text );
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
	 * HTML with links to files of the folder pointed at their copies in
	 * uploads, and those to documents at a placeholder address for each,
	 * which survives the URL cleaning blocks go
	 * through, unlike a relative path.
	 *
	 * @param string $html HTML rendered from Markdown.
	 */
	public function mark( string $html ): string {
		$processor = new \WP_HTML_Tag_Processor( $html );
		while ( $processor->next_tag( 'A' ) ) {
			$href = (string) $processor->get_attribute( 'href' );
			$id   = $this->document( $href );
			$file = 0 === $id && self::is_relative( $href ) && FolderFiles::has_file_name( (string) strtok( $href, '#?' ) ) ? $this->attachment( $href ) : 0;
			if ( $id > 0 ) {
				$processor->set_attribute( 'href', self::PLACEHOLDER . $id );
			} elseif ( $file > 0 ) {
				$processor->set_attribute( 'href', FolderFiles::url( $file ) );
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
	 * An address as the file has it, from what `keep_relative()` made of it.
	 *
	 * @param string $url Address.
	 */
	public static function original( string $url ): string {
		return str_starts_with( $url, self::RELATIVE ) ? rawurldecode( substr( $url, strlen( self::RELATIVE ) ) ) : $url;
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
	public static function is_relative( string $href ): bool {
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
