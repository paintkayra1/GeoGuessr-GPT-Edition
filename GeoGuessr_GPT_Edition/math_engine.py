"""Geographic calculations, scoring, bearings, and lightweight statistics."""
from __future__ import annotations

import math
from statistics import mean
from typing import Any, Iterable

EARTH_RADIUS_KM = 6371.0088
WORLD_SCALE_KM = 14916.0
TURKEY_SCALE_KM = 1650.0
PERFECT_DISTANCE_METERS = 25.0


def _validate_coordinate(latitude: float, longitude: float, label: str) -> tuple[float, float]:
    try:
        lat = float(latitude)
        lon = float(longitude)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} coordinates must be numeric.") from exc
    if not math.isfinite(lat) or not math.isfinite(lon):
        raise ValueError(f"{label} coordinates must be finite numbers.")
    if not -90.0 <= lat <= 90.0:
        raise ValueError(f"{label} latitude must be between -90 and 90 degrees.")
    if not -180.0 <= lon <= 180.0:
        raise ValueError(f"{label} longitude must be between -180 and 180 degrees.")
    return lat, lon


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return great-circle distance in kilometres using the Haversine formula."""
    lat1, lon1 = _validate_coordinate(lat1, lon1, "Start")
    lat2, lon2 = _validate_coordinate(lat2, lon2, "End")
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)
    a = math.sin(delta_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
    # Clamp against floating point drift before asin/sqrt.
    a = min(1.0, max(0.0, a))
    return 2.0 * EARTH_RADIUS_KM * math.asin(math.sqrt(a))


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return great-circle distance in metres."""
    return haversine_km(lat1, lon1, lat2, lon2) * 1000.0


def score_for_distance(
    distance_km: float,
    scale_km: float = WORLD_SCALE_KM,
    perfect_threshold_m: float = PERFECT_DISTANCE_METERS,
) -> int:
    """Apply the requested GeoGuessr-style exponential decay score.

    Formula: round(5000 * exp(-10 * distance_km / scale_km)).
    Distances below ``perfect_threshold_m`` receive a full 5,000 points.
    """
    distance = float(distance_km)
    scale = float(scale_km)
    threshold = float(perfect_threshold_m)
    if not math.isfinite(distance) or distance < 0:
        raise ValueError("distance_km must be a finite, non-negative number.")
    if not math.isfinite(scale) or scale <= 0:
        raise ValueError("scale_km must be a finite, positive number.")
    if not math.isfinite(threshold) or threshold < 0:
        raise ValueError("perfect_threshold_m must be a finite, non-negative number.")
    if distance * 1000.0 < threshold:
        return 5000
    raw = 5000.0 * math.exp(-10.0 * distance / scale)
    return max(0, min(5000, int(math.floor(raw + 0.5))))


def score_guess(
    guess_lat: float,
    guess_lon: float,
    actual_lat: float,
    actual_lon: float,
    map_scope: str = "world",
) -> dict[str, float | int | bool]:
    """Calculate distance, bearing, and points for one guess."""
    distance = haversine_km(guess_lat, guess_lon, actual_lat, actual_lon)
    scale = TURKEY_SCALE_KM if str(map_scope).casefold() == "turkey" else WORLD_SCALE_KM
    points = score_for_distance(distance, scale)
    return {
        "distance_km": distance,
        "distance_m": distance * 1000.0,
        "score": points,
        "scale_km": scale,
        "is_perfect": distance * 1000.0 < PERFECT_DISTANCE_METERS,
        "bearing_degrees": initial_bearing_degrees(guess_lat, guess_lon, actual_lat, actual_lon),
    }


def initial_bearing_degrees(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return initial compass bearing from point 1 to point 2 in [0, 360)."""
    lat1, lon1 = _validate_coordinate(lat1, lon1, "Start")
    lat2, lon2 = _validate_coordinate(lat2, lon2, "End")
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    delta_lambda = math.radians(lon2 - lon1)
    y = math.sin(delta_lambda) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(delta_lambda)
    if abs(x) < 1e-15 and abs(y) < 1e-15:
        return 0.0
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def compass_label(bearing_degrees: float) -> str:
    """Convert a bearing to one of the 16 standard compass labels."""
    bearing = float(bearing_degrees) % 360.0
    labels = ("N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW")
    return labels[int((bearing + 11.25) // 22.5) % 16]


def analyze_statistics(rounds: Iterable[dict[str, Any]]) -> dict[str, float | int]:
    """Aggregate a sequence of round dictionaries.

    Each record may contain ``score`` and either ``distance_km`` or ``distance_m``.
    Missing or invalid optional values are ignored rather than treated as zero.
    """
    records = list(rounds)
    scores: list[float] = []
    distances: list[float] = []
    for record in records:
        if not isinstance(record, dict):
            continue
        score = record.get("score")
        if isinstance(score, (int, float)) and math.isfinite(float(score)):
            scores.append(float(score))
        if isinstance(record.get("distance_km"), (int, float)):
            distance = float(record["distance_km"])
        elif isinstance(record.get("distance_m"), (int, float)):
            distance = float(record["distance_m"]) / 1000.0
        else:
            continue
        if math.isfinite(distance) and distance >= 0:
            distances.append(distance)

    return {
        "rounds_counted": len(scores),
        "total_score": int(round(sum(scores))),
        "average_score": round(mean(scores), 2) if scores else 0.0,
        "best_round_score": int(round(max(scores))) if scores else 0,
        "average_distance_km": round(mean(distances), 3) if distances else 0.0,
        "best_distance_km": round(min(distances), 3) if distances else 0.0,
    }


def score_game(round_scores: Iterable[int]) -> dict[str, int | float]:
    """Summarize one multi-round game, including the 25,000-point ceiling."""
    scores = [int(value) for value in round_scores]
    if any(value < 0 or value > 5000 for value in scores):
        raise ValueError("Every round score must be between 0 and 5000.")
    total = sum(scores)
    return {
        "round_count": len(scores),
        "total_score": total,
        "maximum_possible_score": len(scores) * 5000,
        "average_round_score": round(total / len(scores), 2) if scores else 0.0,
    }


if __name__ == "__main__":
    sample_distance = haversine_km(41.008583, 28.980175, 39.925100, 32.836900)
    print(f"Istanbul to Ankara: {sample_distance:.2f} km")
    print(f"Example score: {score_for_distance(sample_distance, TURKEY_SCALE_KM)}")
