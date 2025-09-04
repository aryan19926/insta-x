import { Audio } from "expo-av";
import { useEffect, useRef, useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";

interface AudioSegment {
    segment_id: string;
    audio_timestamp: string;
    s3_url: string;
    duration_seconds: number;
    segment_number: number;
}

interface AudioAPIResponse {
    segments: AudioSegment[];
    total_count: number;
    latest_timestamp: string;
    oldest_timestamp: string;
}

const MAX_QUEUE_SIZE = 50;

export default function Home() {

    const [showModal, setShowModal] = useState(false);
    const [isAudioStreaming, setIsAudioStreaming] = useState(false);
    const [audioQueue, setAudioQueue] = useState<AudioSegment[]>([]);
    const [currentSegmentIndex, setCurrentSegmentIndex] = useState(0);
    const [isPlaying, setIsPlaying] = useState(false);
    const [shouldStartPlayback, setShouldStartPlayback] = useState(false); // Add this


    const segmentTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const soundRef = useRef<Audio.Sound | null>(null);
    const audioQueueRef = useRef<AudioSegment[]>([]);
    const nextSegmentNumberRef = useRef(0);
    const preloadedSoundsRef = useRef<Map<number, Audio.Sound>>(new Map());
    const isTransitioningRef = useRef(false);


    useEffect(() => {
        setupAudio();
    }, []);

    const setupAudio = async () => {
        try {
            // Request audio permissions
            const { status } = await Audio.requestPermissionsAsync();
            if (status !== 'granted') {
                console.log('Audio permission not granted');
                return;
            }

            // Configure audio session for seamless playback
            await Audio.setAudioModeAsync({
                allowsRecordingIOS: false,
                staysActiveInBackground: true,
                playsInSilentModeIOS: true,
                shouldDuckAndroid: true,
                playThroughEarpieceAndroid: false,
            });

            console.log('Audio setup complete');
        } catch (error) {
            console.error('Error setting up audio:', error);
        }
    };


    const handleRadio = async () => {
        console.log("Radio Button pressed")
        setShowModal(true);
        if (!isAudioStreaming) {
            console.log('🎵 Auto-starting audio stream for manual sync');
            await initializeAudioStream();
        }
    }

    const initializeAudioStream = async () => {
        console.log("Initializing audio stream...");

        await setupAudio();

        // Step 1: Fetch last 10 segments and add them to queue
        await fetchInitialSegments();

        setIsAudioStreaming(true);
    }



    const fetchInitialSegments = async () => {
        console.log("Starting Live Stream");
        try {
            const gameName = 'aryan';
            // Fetch more initial segments to create a proper buffer
            const url = `http://204.236.250.232:8000/api/v1/db/segments/latest/${gameName}?limit=30`;

            const response = await fetch(url);
            if (response.ok) {
                const data: AudioAPIResponse = await response.json();

                if (data.segments.length > 0) {
                    const sortedSegments = data.segments.sort((a, b) => a.segment_number - b.segment_number);

                    setAudioQueue(sortedSegments);
                    const highestSegmentNumber = Math.max(...data.segments.map(s => s.segment_number));

                    // Set the next segment number to fetch (highest + 1)
                    nextSegmentNumberRef.current = highestSegmentNumber + 1;

                    // For live streaming, start playing from the middle of the buffer
                    // This gives us safety margin from both ends
                    const startIndex = Math.floor(sortedSegments.length / 3); // Start from 1/3 into the buffer
                    setCurrentSegmentIndex(startIndex);

                    console.log(`Initial buffer: ${sortedSegments.length} segments, starting playback at index ${startIndex} (segment ${sortedSegments[startIndex]?.segment_number})`);
                    console.log(`Next segment to fetch: ${nextSegmentNumberRef.current}`);

                    setShouldStartPlayback(true);

                    // Start continuously checking for new segments
                    startContinuousSegmentAddition();
                }
            }
            else {
                console.error('Failed to fetch initial segments:', response.status);
            }

            setIsAudioStreaming(true);
        } catch (e) {
            console.log(e);
        }
    }

    const startContinuousSegmentAddition = () => {
        // For live streaming, we need to maintain a buffer behind the live edge
        // Check for new segments every 2 seconds to reduce API calls
        segmentTimerRef.current = setInterval(() => {
            checkForNewSegments();
        }, 2000);

        // Also add a health check every 5 seconds to ensure playback continues
        const healthCheckInterval = setInterval(() => {
            const queueLength = audioQueueRef.current.length;
            const currentIndex = currentSegmentIndex;

            if (queueLength > 0 && !isPlaying && currentIndex < queueLength - 1) {
                console.log('🔄 Health check: Restarting playback');
                playSegment(currentIndex);
            }
        }, 5000);

        // Store the health check interval for cleanup
        return () => {
            clearInterval(healthCheckInterval);
        };
    };

    const stopContinuousSegmentAddition = () => {
        if (segmentTimerRef.current) {
            clearInterval(segmentTimerRef.current);
            segmentTimerRef.current = null;
        }
    };


    const checkForNewSegments = async () => {
        try {
            const gameName = 'aryan';
            const url = `http://204.236.250.232:8000/api/v1/db/segments/latest/${gameName}?limit=20&after=${nextSegmentNumberRef.current}`;

            const response = await fetch(url);
            if (response.ok) {
                const data: AudioAPIResponse = await response.json();

                if (data.segments.length > 0) {
                    console.log(`Found ${data.segments.length} new segments`);

                    // Sort segments by segment_number to ensure proper order
                    const newSegments = data.segments.sort((a, b) => a.segment_number - b.segment_number);

                    // Add new segments to the queue
                    setAudioQueue(prevQueue => {
                        const updatedQueue = [...prevQueue, ...newSegments];

                        // Maintain MAX_QUEUE_SIZE by removing oldest segments
                        if (updatedQueue.length > MAX_QUEUE_SIZE) {
                            const segmentsToRemove = updatedQueue.length - MAX_QUEUE_SIZE;
                            const trimmedQueue = updatedQueue.slice(segmentsToRemove);

                            // Adjust current index if we removed segments before it
                            if (segmentsToRemove > 0) {
                                setCurrentSegmentIndex(prev => {
                                    const newIndex = Math.max(0, prev - segmentsToRemove);
                                    console.log(`Adjusting current index from ${prev} to ${newIndex} (removed ${segmentsToRemove} segments)`);
                                    return newIndex;
                                });
                            }

                            console.log(`Removed ${segmentsToRemove} old segments, queue size: ${trimmedQueue.length}`);

                            // Log buffer status after cleanup
                            setTimeout(() => logBufferStatus(), 100);

                            return trimmedQueue;
                        }

                        return updatedQueue;
                    });

                    // Update next segment number
                    const highestSegmentNumber = Math.max(...newSegments.map(s => s.segment_number));
                    nextSegmentNumberRef.current = highestSegmentNumber + 1;

                    console.log(`Updated next segment number to: ${nextSegmentNumberRef.current}`);

                    // Log buffer status after updating
                    logBufferStatus();
                }
            }
        } catch (error) {
            console.error('Error checking for new segments:', error);
        }
    };

    const preloadSegment = async (index: number) => {
        if (preloadedSoundsRef.current.has(index)) {
            return; // Already preloaded
        }

        try {
            const segment = audioQueueRef.current[index];
            if (!segment) return;

            const { sound } = await Audio.Sound.createAsync(
                { uri: segment.s3_url },
                { shouldPlay: false }
            );

            preloadedSoundsRef.current.set(index, sound);
            console.log(`Preloaded segment ${index}: ${segment.segment_number}`);
        } catch (e) {
            console.error('Error preloading segment:', e);
        }
    };

    const preloadNextSegments = async (currentIndex: number) => {
        // Preload next 2-3 segments for smooth transitions
        const segmentsToPreload = [1, 2, 3].map(offset => currentIndex + offset);

        for (const index of segmentsToPreload) {
            if (index < audioQueueRef.current.length) {
                await preloadSegment(index);
            }
        }
    };

    const cleanupOldPreloadedSounds = (currentIndex: number) => {
        // Clean up preloaded sounds that are no longer needed
        const keysToRemove: number[] = [];
        preloadedSoundsRef.current.forEach((sound, index) => {
            if (index < currentIndex - 1) { // Keep only current and next segments
                keysToRemove.push(index);
            }
        });

        keysToRemove.forEach(index => {
            const sound = preloadedSoundsRef.current.get(index);
            if (sound) {
                sound.unloadAsync();
                preloadedSoundsRef.current.delete(index);
            }
        });
    };

    const logBufferStatus = () => {
        const queueLength = audioQueueRef.current.length;
        const currentIndex = currentSegmentIndex;
        const oldestSegment = audioQueueRef.current[0]?.segment_number;
        const newestSegment = audioQueueRef.current[queueLength - 1]?.segment_number;
        const currentSegment = audioQueueRef.current[currentIndex]?.segment_number;

        console.log(`📊 Buffer Status: Queue=${queueLength}, Current=${currentIndex}, Oldest=${oldestSegment}, Newest=${newestSegment}, Playing=${currentSegment}`);

        // Calculate latency (how far behind live we are)
        if (oldestSegment && newestSegment) {
            const latencySegments = newestSegment - currentSegment;
            const latencySeconds = latencySegments * 1; // Assuming 1 second per segment
            console.log(`⏱️  Latency: ${latencySegments} segments (${latencySeconds}s) behind live`);
        }
    };

    const playSegment = async (index: number) => {
        const currentQueueLength = audioQueueRef.current.length;
        if (index >= currentQueueLength) {
            console.log('Segment index out of bounds Or Queue is empty');
            return;
        }

        try {
            const segment = audioQueueRef.current[index];
            console.log(`Playing segment ${index}: ${segment.segment_number}`);

            // Preload next segments for smooth transitions
            preloadNextSegments(index);

            // Clean up old preloaded sounds to manage memory
            cleanupOldPreloadedSounds(index);

            // Check if we have a preloaded sound for this segment
            let sound: Audio.Sound;
            if (preloadedSoundsRef.current.has(index)) {
                sound = preloadedSoundsRef.current.get(index)!;
                preloadedSoundsRef.current.delete(index); // Remove from preloaded map
            } else {
                // Fallback: create new sound if not preloaded
                const { sound: newSound } = await Audio.Sound.createAsync(
                    { uri: segment.s3_url },
                    { shouldPlay: false }
                );
                sound = newSound;
            }

            // Stop current sound if playing
            if (soundRef.current) {
                await soundRef.current.stopAsync();
                await soundRef.current.unloadAsync();
            }

            soundRef.current = sound;
            setCurrentSegmentIndex(index);
            setIsPlaying(true);

            // Start playing immediately
            await sound.playAsync();

            // Set up listener for when audio finishes
            sound.setOnPlaybackStatusUpdate((status) => {
                if (status.isLoaded && status.didJustFinish) {
                    // Auto-play next segment immediately for smooth transition
                    playNextSegment(index);
                }
            });
        } catch (e) {
            console.error('Error playing audio:', e);
        }
    }
    const playNextSegment = (currentIndex: number) => {
        if (isTransitioningRef.current) {
            return; // Prevent multiple transitions
        }

        const nextIndex = currentIndex + 1;
        const currentQueueLength = audioQueueRef.current.length;
        console.log(`playNextSegment: currentIndex=${currentIndex}, nextIndex=${nextIndex}, queueLength=${currentQueueLength}`);

        if (nextIndex < currentQueueLength) {
            console.log(`Playing next segment: ${nextIndex}`);
            isTransitioningRef.current = true;

            // Minimal delay to ensure smooth transition (adjust as needed)
            setTimeout(() => {
                playSegment(nextIndex);
                isTransitioningRef.current = false;
            }, 20); // 20ms delay for smooth transition
        } else {
            console.log('Reached end of queue, waiting for more segments...');
            console.log('Queue contents:', audioQueueRef.current.map((seg, idx) => `${idx}: ${seg.segment_number}`));

            // For live streaming, we should never reach the end of the queue
            // If we do, it means there's an issue with the sliding window
            console.log('⚠️  Warning: Reached end of queue in live stream. This should not happen.');
            console.log('Current buffer state:', {
                currentIndex,
                queueLength: currentQueueLength,
                oldestSegment: audioQueueRef.current[0]?.segment_number,
                newestSegment: audioQueueRef.current[currentQueueLength - 1]?.segment_number
            });

            // Force a check for new segments
            checkForNewSegments();
        }
    }

    // Update the ref whenever audioQueue changes
    useEffect(() => {
        audioQueueRef.current = audioQueue;
        console.log('Audio queue length changed:', audioQueueRef.current.length);
    }, [audioQueue]);

    // Add this useEffect to start playback after state updates
    useEffect(() => {
        if (shouldStartPlayback && audioQueueRef.current.length > 0) {
            console.log('Starting playback with queue length:', audioQueueRef.current.length);
            playSegment(0);
            setShouldStartPlayback(false); // Reset the flag
        }
    }, [shouldStartPlayback, audioQueue]);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            if (soundRef.current) {
                soundRef.current.unloadAsync();
            }
            if (segmentTimerRef.current) {
                clearInterval(segmentTimerRef.current);
            }
            // Cleanup preloaded sounds
            preloadedSoundsRef.current.forEach((sound) => {
                sound.unloadAsync();
            });
            preloadedSoundsRef.current.clear();
        };
    }, []);









    return (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <TouchableOpacity
                onPress={handleRadio}
            >
                <Text>Play Live Radio</Text>
            </TouchableOpacity>
            {
                (showModal) && (
                    <View>
                        <Text>Audio Controls</Text>
                    </View>
                )
            }
        </View>
    );
}