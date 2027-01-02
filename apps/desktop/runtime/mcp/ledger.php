<?php
/**
 * What the desktop app knows about the AI apps on this computer: whether they
 * can read at all, who asked to connect, what the person answered, and what
 * each session read.
 *
 * Kept in files next to the site, not in its database, so relay.php can check
 * them without opening WordPress. Both sides use this class.
 *
 * @package Cortext
 */

final class Cortext_AI_Ledger {

	public const WAITING = 'waiting';
	public const ALLOWED = 'allowed';
	public const PAUSED  = 'paused';
	public const BLOCKED = 'blocked';
	public const OFF     = 'off';

	private const DAYS_KEPT = 30;

	/** Programs that only start others, so they don't say who is asking. */
	private const LAUNCHERS = array( 'sh', 'bash', 'zsh', 'dash', 'fish', 'env', 'login', 'timeout', 'sandbox-exec' );

	/** Programs that run someone else's code, so their maker isn't the tool's. */
	private const INTERPRETERS = '/^(node|bun|deno|npx|uv|ruby|perl|osascript|php[\d.]*|python[\d.]*)$/i';

	private string $dir;

	/** @var resource|null Held for as long as this process's session lasts. */
	private $session_lock = null;

	/** @param string $site Folder that holds the desktop site. */
	public function __construct( string $site ) {
		$this->dir = rtrim( $site, '/\\' ) . '/.ai-tools';
	}

	/**
	 * The switch, connections and sessions, as they are now.
	 *
	 * @return array{on:bool,connections:array<string,array<string,mixed>>,sessions:array<string,array<string,mixed>>}
	 */
	public function read(): array {
		if ( ! is_file( "{$this->dir}/.lock" ) ) {
			return $this->load();
		}
		// Windows can't replace the file while another process reads it.
		$lock = fopen( "{$this->dir}/.lock", 'r' );
		flock( $lock, LOCK_SH );
		$state = $this->load();
		fclose( $lock );
		return $state;
	}

	/**
	 * Reads the state, without waiting for a change to finish. Until someone
	 * turns it on, it's off.
	 *
	 * @return array{on:bool,connections:array<string,array<string,mixed>>,sessions:array<string,array<string,mixed>>}
	 */
	private function load(): array {
		$state = is_file( "{$this->dir}/state.json" )
			? json_decode( (string) file_get_contents( "{$this->dir}/state.json" ), true )
			: null;
		return ( is_array( $state ) ? $state : array() ) + array(
			'on'          => false,
			'connections' => array(),
			'sessions'    => array(),
		);
	}

	/**
	 * Changes the state, one process at a time.
	 *
	 * @param callable $change Takes the state and returns the new one.
	 * @return array<string,mixed> The new state.
	 */
	public function change( callable $change ): array {
		if ( ! is_dir( $this->dir ) ) {
			mkdir( $this->dir, 0700, true );
		}
		$lock = fopen( "{$this->dir}/.lock", 'c' );
		flock( $lock, LOCK_EX );
		$state = $change( $this->load() );
		$next  = "{$this->dir}/state.json.next";
		file_put_contents( $next, json_encode( $state, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE ) );
		chmod( $next, 0600 );
		rename( $next, "{$this->dir}/state.json" );
		fclose( $lock );
		return $state;
	}

	/**
	 * Adds what a session did. Holds IDs and search words, never content.
	 *
	 * @param array<string,mixed> $entry What happened.
	 */
	public function record( array $entry ): void {
		$file = "{$this->dir}/activity.jsonl";
		file_put_contents( $file, json_encode( $entry + array( 'at' => time() ), JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE ) . "\n", FILE_APPEND | LOCK_EX );
		chmod( $file, 0600 );
	}

	/**
	 * What sessions did in the last days, oldest first.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	public function activity(): array {
		$file = is_file( "{$this->dir}/activity.jsonl" ) ? fopen( "{$this->dir}/activity.jsonl", 'r' ) : false;
		if ( ! $file ) {
			return array();
		}
		// Another process could be halfway through taking the old entries out.
		flock( $file, LOCK_SH );
		$lines = explode( "\n", (string) stream_get_contents( $file ) );
		fclose( $file );
		return self::recent( $lines );
	}

	/**
	 * Decodes the entries that are still kept.
	 *
	 * @param string[] $lines Entries, as JSON.
	 * @return array<int,array<string,mixed>>
	 */
	private static function recent( array $lines ): array {
		$since = time() - self::DAYS_KEPT * 86400;
		return array_values(
			array_filter(
				array_map( static fn( string $line ) => json_decode( $line, true ), $lines ),
				static fn( $entry ): bool => is_array( $entry ) && $entry['at'] >= $since
			)
		);
	}

	/** Whether the person lets AI apps read. Nothing reads while it's off. */
	public function is_on(): bool {
		return true === $this->read()['on'];
	}

	public function turn( bool $on ): void {
		$this->change( static fn( array $state ): array => array( 'on' => $on ) + $state );
	}

	/** Notes that a document was hidden, for the answers being prepared. */
	public function note_hidden(): void {
		$this->change( static fn( array $state ): array => array( 'hides' => ( $state['hides'] ?? 0 ) + 1 ) + $state );
	}

	/** Forgets what every session did. The ones still running stay connected. */
	public function clear_activity(): void {
		if ( is_file( "{$this->dir}/activity.jsonl" ) ) {
			unlink( "{$this->dir}/activity.jsonl" );
		}
		$this->change( fn( array $state ): array => $this->without_sessions( $state, array( $this, 'is_running' ) ) );
	}

	/** Removes what's older than the days kept, from the files too. */
	private function forget_old(): void {
		$file = is_file( "{$this->dir}/activity.jsonl" ) ? fopen( "{$this->dir}/activity.jsonl", 'r+' ) : false;
		if ( $file ) {
			// The same lock that adding an entry takes.
			flock( $file, LOCK_EX );
			$lines = array_filter( explode( "\n", (string) stream_get_contents( $file ) ) );
			$kept  = self::recent( $lines );
			if ( count( $kept ) < count( $lines ) ) {
				ftruncate( $file, 0 );
				rewind( $file );
				foreach ( $kept as $entry ) {
					fwrite( $file, json_encode( $entry, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE ) . "\n" );
				}
			}
			fclose( $file );
		}
		$since = time() - self::DAYS_KEPT * 86400;
		$this->change( fn( array $state ): array => $this->without_sessions( $state, fn( array $session, string $id ): bool => $session['since'] >= $since || $this->is_running( $session, $id ) ) );
	}

	/**
	 * Keeps some sessions, and forgets the connections that nobody answered or
	 * that can't be recognized again once their sessions are gone.
	 *
	 * @param array<string,mixed> $state State.
	 * @param callable            $keep  Takes a session and its ID.
	 * @return array<string,mixed>
	 */
	private function without_sessions( array $state, callable $keep ): array {
		$state['sessions']    = array_filter( $state['sessions'], $keep, ARRAY_FILTER_USE_BOTH );
		$used                 = array_column( $state['sessions'], 'connection', 'connection' );
		$state['connections'] = array_filter(
			$state['connections'],
			static fn( array $connection, string $id ): bool => isset( $used[ $id ] ) || ( self::WAITING !== $connection['state'] && ! empty( $connection['known'] ) ),
			ARRAY_FILTER_USE_BOTH
		);
		foreach ( scandir( $this->dir ) as $file ) {
			if ( str_ends_with( $file, '.session' ) && ! isset( $state['sessions'][ basename( $file, '.session' ) ] ) ) {
				unlink( "{$this->dir}/{$file}" );
			}
		}
		return $state;
	}

	/**
	 * Notes that an AI tool introduced itself. One that hasn't connected before
	 * waits for the person's answer.
	 *
	 * @param string $session Session ID.
	 * @param string $client  Name the tool gives itself.
	 */
	public function introduce( string $session, string $client ): void {
		$program = self::calling_program();
		$known   = '' !== $program['team'] || '' !== $program['path'];
		// A different program using the same name is a different connection, and
		// one that can't be told apart from others is new every time.
		$id = substr( hash( 'sha256', $client . "\0" . ( $program['team'] ?: $program['path'] ?: $session ) ), 0, 16 );

		if ( ! is_dir( $this->dir ) ) {
			mkdir( $this->dir, 0700, true );
		}
		$this->forget_old();
		$this->change(
			function ( array $state ) use ( $id, $session, $client, $program, $known ): array {
				// Locked until this process ends, however it does.
				$this->session_lock = fopen( "{$this->dir}/{$session}.session", 'c' );
				flock( $this->session_lock, LOCK_EX );

				$state['connections'][ $id ]          ??= array(
					'client' => $client,
					'state'  => self::WAITING,
					'since'  => time(),
					'known'  => $known,
					'roots'  => null,
				);
				$state['connections'][ $id ]['program'] = $program;
				$state['sessions'][ $session ]          = array(
					'connection' => $id,
					'folder'     => (string) getcwd(),
					'since'      => time(),
				);
				return $state;
			}
		);
	}

	/** Notes that this process's session is over. */
	public function leave( string $session ): void {
		if ( $this->session_lock ) {
			fclose( $this->session_lock );
			unlink( "{$this->dir}/{$session}.session" );
			$this->session_lock = null;
		}
	}

	/**
	 * What a session can read, from the last answer the person gave.
	 *
	 * @param string $session Session ID.
	 * @return array{state:string,roots:int[]|null,hides:int} The state is one
	 *     of the constants or `stopped`. The roots are the documents chosen for
	 *     the tool, or null for all. Hides changes when a document is hidden.
	 */
	public function access( string $session ): array {
		$state      = $this->read();
		$current    = $state['sessions'][ $session ] ?? array();
		$connection = $state['connections'][ $current['connection'] ?? '' ] ?? null;
		$hides      = $state['hides'] ?? 0;
		if ( true !== $state['on'] ) {
			return array(
				'state' => self::OFF,
				'roots' => array(),
				'hides' => $hides,
			);
		}
		if ( ! $connection || ! empty( $current['stopped'] ) ) {
			return array(
				'state' => 'stopped',
				'roots' => array(),
				'hides' => $hides,
			);
		}
		return array(
			'state' => self::WAITING === $connection['state'] && ! empty( $current['once'] ) ? self::ALLOWED : $connection['state'],
			'roots' => $connection['roots'],
			'hides' => $hides,
		);
	}

	/**
	 * Whether the process of a session is still there.
	 *
	 * @param array<string,mixed> $session Session.
	 * @param string              $id      Session ID.
	 */
	public function is_running( array $session, string $id ): bool {
		$file = is_file( "{$this->dir}/{$id}.session" ) ? fopen( "{$this->dir}/{$id}.session", 'r' ) : false;
		if ( ! $file ) {
			return false;
		}
		$is_free = flock( $file, LOCK_SH | LOCK_NB );
		fclose( $file );
		return ! $is_free;
	}

	/**
	 * The program that started this process, and who signed it. That can be an
	 * editor running a tool that someone else made. The path is empty when it
	 * can't be told for sure.
	 *
	 * @return array{path:string,team:string,signer:string}
	 */
	private static function calling_program(): array {
		$pid  = function_exists( 'posix_getppid' ) ? posix_getppid() : 0;
		$path = '';
		for ( $step = 0; $pid > 1 && $step < 8; $step++ ) {
			$line = trim( (string) shell_exec( 'ps -o ppid=,comm= -p ' . (int) $pid . ' 2>/dev/null' ) );
			if ( ! preg_match( '/^(\d+)\s+(.+)$/', $line, $parts ) ) {
				break;
			}
			// Some programs rename themselves, so ask the system for the file.
			$path = $parts[2];
			if ( '/' !== $path[0] && preg_match( '~^n(/.+)$~m', (string) shell_exec( 'lsof -a -p ' . (int) $pid . ' -d txt -Fn 2>/dev/null' ), $file ) ) {
				$path = $file[1];
			}
			if ( ! in_array( ltrim( basename( $path ), '-' ), self::LAUNCHERS, true ) ) {
				break;
			}
			$path = '';
			$pid  = (int) $parts[1];
		}

		if ( preg_match( self::INTERPRETERS, ltrim( basename( $path ), '-' ) ) ) {
			// Only the script says who it is, and only when it comes first and is
			// a file: options can load other code, and a name isn't a place.
			$command = preg_split( '/\s+/', trim( (string) shell_exec( 'ps -o args= -p ' . (int) $pid . ' 2>/dev/null' ) ) );
			$script  = $command[1] ?? '';
			if ( '/' !== ( $script[0] ?? '' ) ) {
				preg_match( '~^n(/.*)$~m', (string) shell_exec( 'lsof -a -p ' . (int) $pid . ' -d cwd -Fn 2>/dev/null' ), $folder );
				$script = isset( $folder[1] ) ? "{$folder[1]}/{$script}" : '';
			}
			$script = is_file( $script ) ? realpath( $script ) : '';
			return array(
				'path'   => '' === $script ? '' : "{$path} {$script}",
				'team'   => '',
				'signer' => '',
			);
		}

		$path      = is_file( $path ) ? $path : '';
		$signature = '' !== $path
			? (string) shell_exec( 'codesign -dv --verbose=2 ' . escapeshellarg( $path ) . ' 2>&1' )
			: '';
		// The details above can be copied; this checks that they hold.
		$holds = '' !== $signature && 'yes' === trim( (string) shell_exec( 'codesign --verify -R="anchor apple generic" ' . escapeshellarg( $path ) . ' >/dev/null 2>&1 && echo yes' ) );
		return array(
			'path'   => $path,
			'team'   => $holds && preg_match( '/^TeamIdentifier=([A-Z0-9]{10})$/m', $signature, $team ) ? $team[1] : '',
			'signer' => $holds && preg_match( '/^Authority=Developer ID Application: (.+) \([A-Z0-9]{10}\)$/m', $signature, $name ) ? $name[1] : '',
		);
	}
}
