import Slider from '@react-native-community/slider';
import { Audio } from 'expo-av';
import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Button, StyleSheet, Text, View } from 'react-native';

// Type definitions
interface PlayerSubscription {
    remove: () => void;
}

type PlayerStatus = 'idle' | 'loading' | 'readyToPlay' | 'error';

// HLS Server Configuration
const HLS_SERVER_URL = 'http://192.168.29.118:8001'; // Your computer's IP address
const HLS_PLAYLIST_URL = `${HLS_SERVER_URL}/live/stream.m3u8`;

export default function HLSLivePlayer() {
    const [error, setError] = useState<string | null>(null);
    const [volume, setVolume] = useState(1.0);
    const [isPlaying, setIsPlaying] = useState(false);
    const [status, setStatus] = useState<PlayerStatus>('idle');
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [isSeeking, setIsSeeking] = useState(false);

    // Initialize player with null - will load HLS URL after segments are available
    const player = useVideoPlayer(null, (p) => {
        if (p) {
            p.volume = volume;
            p.playbackRate = 1.0;
            p.staysActiveInBackground = true;
            p.showNowPlayingNotification = true;
            p.muted = false; // Ensure not muted
            p.loop = false;
            p.bufferOptions = {
                minBufferForPlayback: 1.0, // Increased for stability
                preferredForwardBufferDuration: 5, // More buffer for stability
                waitsToMinimizeStalling: true, // Wait for buffer to minimize stalling
            };
            console.log('Player initialized with null - will load HLS URL after segments are ready');
            console.log('Player volume:', p.volume, 'muted:', p.muted);
        }
    });

    // Configure audio mode
    useEffect(() => {
        const configureAudio = async () => {
            try {
                await Audio.setAudioModeAsync({
                    allowsRecordingIOS: false,
                    staysActiveInBackground: true,
                    playsInSilentModeIOS: true,
                    shouldDuckAndroid: false,
                    playThroughEarpieceAndroid: false,
                });
                console.log('Audio mode configured successfully');
            } catch (error) {
                console.error('Failed to configure audio mode:', error);
            }
        };
        configureAudio();
    }, []);


    // Set up player event listeners
    useEffect(() => {
        if (!player) return;

        const subscriptions: PlayerSubscription[] = [];

        // Playing state change
        subscriptions.push(
            player.addListener('playingChange', ({ isPlaying: playing }) => {
                setIsPlaying(playing);
                console.log('Playing state:', playing, 'Volume:', player.volume, 'Muted:', player.muted);
                console.log('Player status:', player.status, 'Duration:', player.duration, 'Current time:', player.currentTime);
            })
        );

        // Time update listener for seek functionality
        subscriptions.push(
            player.addListener('timeUpdate', ({ currentTime: time }) => {
                if (!isSeeking) {
                    setCurrentTime(time);
                }
            })
        );

        // Status change
        subscriptions.push(
            player.addListener('statusChange', ({ status: playerStatus, error: playerError }) => {
                setStatus(playerStatus);
                console.log('Status:', playerStatus, 'Error:', playerError);

                // Handle player status changes
                if (playerStatus === 'readyToPlay') {
                    console.log('Player ready to play');
                } else if (playerStatus === 'idle') {
                    console.log('Player is idle');
                }

                if (playerError) {
                    console.error('Player error:', playerError);
                    setError(playerError.message || 'Player error occurred');

                    // Handle specific CoreMedia errors
                    if (playerError.message && playerError.message.includes('-12317')) {
                        console.log('CoreMedia -12317 error detected, attempting recovery...');
                        // Wait a moment then retry
                        setTimeout(() => {
                            if (player && player.status === 'error') {
                                console.log('Retrying HLS stream after error...');
                                player.replaceAsync({ uri: HLS_PLAYLIST_URL }).then(() => {
                                    player.play();
                                }).catch((retryError) => {
                                    console.error('Retry failed:', retryError);
                                });
                            }
                        }, 2000);
                    }
                }
            })
        );


        return () => {
            subscriptions.forEach(sub => sub?.remove());
        };
    }, [player, isPlaying]);


    // Volume handler
    const handleVolumeChange = (value: number) => {
        setVolume(value);
        if (player) {
            player.volume = value;
        }
    };

    // Seek handler
    const handleSeek = (value: number) => {
        if (player && player.duration && player.duration > 0) {
            const seekTime = value * player.duration;
            setCurrentTime(seekTime);
            player.currentTime = seekTime;
        }
    };

    // Seek start handler
    const handleSeekStart = () => {
        setIsSeeking(true);
    };

    // Seek complete handler
    const handleSeekComplete = (value: number) => {
        setIsSeeking(false);
        handleSeek(value);
    };

    // Format time helper function
    const formatTime = (timeInSeconds: number) => {
        const minutes = Math.floor(timeInSeconds / 60);
        const seconds = Math.floor(timeInSeconds % 60);
        return `${minutes}:${seconds.toString().padStart(2, '0')}`;
    };

    // Seek forward 10 seconds
    const seekForward = () => {
        console.log('Seek forward button pressed');
        console.log('Player exists:', !!player);
        console.log('Player duration:', player?.duration);
        console.log('Current time:', currentTime);

        if (player) {
            const newTime = currentTime + 10;
            console.log('Seeking forward to:', newTime);
            setCurrentTime(newTime);
            player.currentTime = newTime;
            console.log('Seek forward completed');
        } else {
            console.log('Cannot seek forward - player not available');
        }
    };

    // Seek backward 10 seconds
    const seekBackward = () => {
        console.log('Seek backward button pressed');
        console.log('Player exists:', !!player);
        console.log('Current time:', currentTime);

        if (player) {
            const newTime = Math.max(currentTime - 10, 0);
            console.log('Seeking backward to:', newTime);
            setCurrentTime(newTime);
            player.currentTime = newTime;
            console.log('Seek backward completed');
        } else {
            console.log('Cannot seek backward - player not available');
        }
    };


    // Start audio playback and trigger playlist generation
    const startAudio = async () => {
        if (!player) return;

        console.log('Starting audio and playlist generation...');

        // Clear any previous errors
        setError(null);

        try {
            // First, trigger playlist generation on server
            const response = await fetch(`${HLS_SERVER_URL}/api/start-generation`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
            });

            if (response.ok) {
                const data = await response.json();
                console.log('Playlist generation started:', data);

                // Check if we have at least 5 segments before starting
                if (data.cached_segments < 5) {
                    console.log(`Only ${data.cached_segments} segments available, waiting for more...`);
                    setError(`Insufficient segments (${data.cached_segments}/5). Please try again.`);
                    return;
                }

                console.log(`✅ Playlist has ${data.cached_segments} segments - proceeding with playback`);

                // Wait a moment for server to process, then load HLS URL
                setTimeout(async () => {
                    try {
                        await player.replaceAsync({ uri: HLS_PLAYLIST_URL });

                        // Ensure volume is set and not muted
                        player.volume = 1.0;
                        player.muted = false;

                        // Start playing - HLS protocol will handle the rest
                        player.play();
                        console.log('Audio started - HLS protocol will handle stream updates');
                    } catch (loadError) {
                        console.error('Failed to load HLS stream:', loadError);
                        setError('Failed to load HLS stream');
                    }
                }, 1000); // Wait 1 second for server to have segments ready

            } else {
                console.error('Failed to start playlist generation:', response.status);
                setError('Failed to start playlist generation');
            }

        } catch (error) {
            console.error('Failed to start audio:', error);
            setError('Failed to start audio stream');
        }
    };

    // Toggle playback (pause/resume)
    const togglePlayback = () => {
        if (!player) return;

        console.log('Toggle playback - Current state:', isPlaying, 'Volume:', player.volume, 'Muted:', player.muted);

        if (isPlaying) {
            player.pause();
        } else {
            player.play();
        }
    };





    if (error) {
        return (
            <View style={styles.container}>
                <Text style={styles.title}>HLS Live Audio Stream</Text>
                <Text style={styles.error}>{error}</Text>
                <Button title="Retry" onPress={() => setError(null)} />
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <Text style={styles.title}>HLS Live Audio Stream</Text>

            {player && (
                <View style={styles.audioContainer}>
                    <VideoView
                        player={player}
                        style={styles.hiddenVideo}
                        nativeControls={false}
                    />
                </View>
            )}



            <View style={styles.infoContainer}>
                {player && (
                    <>
                        <Text>Duration: {player.duration ? player.duration.toFixed(1) + 's' : 'Unknown'}</Text>
                        <Text>Current time: {currentTime.toFixed(1)}s</Text>
                        <Text>Live stream: {player.isLive ? 'Yes' : 'No'}</Text>
                    </>
                )}
            </View>

            {/* Seek Controls - Always Visible */}
            <View style={styles.sliderContainer}>
                {player && player.duration && player.duration > 0 ? (
                    <>
                        <Text>Seek: {formatTime(currentTime)} / {formatTime(player.duration)}</Text>
                        <Slider
                            style={styles.slider}
                            minimumValue={0}
                            maximumValue={1}
                            value={player.duration > 0 ? currentTime / player.duration : 0}
                            onValueChange={handleSeek}
                            onSlidingStart={handleSeekStart}
                            onSlidingComplete={handleSeekComplete}
                            minimumTrackTintColor="#4CAF50"
                            maximumTrackTintColor="#d3d3d3"
                        />
                    </>
                ) : (
                    <Text>Seek controls will appear when audio is loaded</Text>
                )}

                {/* Seek Buttons - Always visible */}
                <View style={styles.seekButtonsContainer}>
                    <Button
                        title="⏪ -10s"
                        onPress={() => {
                            console.log('Backward button onPress triggered');
                            seekBackward();
                        }}
                        color="#FF9800"
                        disabled={!player || currentTime <= 0}
                    />
                    <Button
                        title="+10s ⏩"
                        onPress={() => {
                            console.log('Forward button onPress triggered');
                            seekForward();
                        }}
                        color="#FF9800"
                        disabled={!player}
                    />
                </View>

                {/* Debug Info */}
                <View style={styles.debugContainer}>
                    <Text style={styles.debugText}>Debug Info:</Text>
                    <Text style={styles.debugText}>Player exists: {player ? 'Yes' : 'No'}</Text>
                    <Text style={styles.debugText}>Duration: {player?.duration || 'None'}</Text>
                    <Text style={styles.debugText}>Current time: {currentTime.toFixed(1)}s</Text>
                    <Text style={styles.debugText}>Is playing: {isPlaying ? 'Yes' : 'No'}</Text>
                    <Button
                        title="Test Button"
                        onPress={() => {
                            console.log('Test button pressed - buttons are working!');
                            alert('Test button works!');
                        }}
                        color="#2196F3"
                    />
                </View>
            </View>

            {/* Main Play Button */}
            <View style={styles.startButtonContainer}>
                <Button
                    title={isPlaying ? "⏸️ PAUSE STREAM" : "🎵 START LIVE STREAM"}
                    onPress={isPlaying ? togglePlayback : startAudio}
                    color={isPlaying ? "#FF9800" : "#4CAF50"}
                    disabled={!player}
                />
            </View>


            <View style={styles.sliderContainer}>
                <Text>Volume: {Math.round(volume * 100)}%</Text>
                <Slider
                    style={styles.slider}
                    minimumValue={0}
                    maximumValue={1}
                    value={volume}
                    onValueChange={handleVolumeChange}
                    minimumTrackTintColor="#1976d2"
                    maximumTrackTintColor="#d3d3d3"
                />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        padding: 20,
        backgroundColor: '#fff',
        justifyContent: 'center',
    },
    title: {
        fontSize: 24,
        fontWeight: 'bold',
        textAlign: 'center',
        marginBottom: 20,
    },
    audioContainer: {
        height: 0,
        overflow: 'hidden',
    },
    hiddenVideo: {
        width: 0,
        height: 0,
        opacity: 0,
    },
    error: {
        color: 'red',
        textAlign: 'center',
        marginBottom: 10,
    },
    infoContainer: {
        alignItems: 'center',
        marginBottom: 20,
    },
    startButtonContainer: {
        alignItems: 'center',
        marginBottom: 30,
        paddingVertical: 20,
    },
    sliderContainer: {
        marginVertical: 10,
        paddingHorizontal: 20,
    },
    slider: {
        width: '100%',
        height: 40,
    },
    seekThumb: {
        backgroundColor: '#4CAF50',
        width: 20,
        height: 20,
    },
    seekButtonsContainer: {
        flexDirection: 'row',
        justifyContent: 'space-around',
        alignItems: 'center',
        marginTop: 15,
        gap: 20,
    },
    debugContainer: {
        marginTop: 20,
        padding: 10,
        backgroundColor: '#f0f0f0',
        borderRadius: 5,
    },
    debugText: {
        fontSize: 12,
        color: '#666',
        marginBottom: 2,
    },
});