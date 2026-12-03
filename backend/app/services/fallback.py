from __future__ import annotations

from datetime import datetime, timezone
from typing import Dict

from app.data.pune_metro import STATIONS
from app.models import (
    AnalyzeFrameResponse,
    DispatchRecommendation,
    ForecastWindow,
    MultilingualAlert,
    PerceptionResult,
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_cached_analysis_fallback(station_id: str, scenario: str = "office_rush") -> AnalyzeFrameResponse:
    """Return a deterministic, realistic Pune Metro surge analysis when offline or without API key."""
    station = STATIONS.get(station_id, STATIONS["hinjawadi-phase-2"])
    sid = station["id"]
    name = station["short_name"]
    line_id = station["line_id"]
    bus_route = station["feeder_bus"]["route"]

    if sid == "balewadi" or scenario == "balewadi_hold":
        perception = PerceptionResult(
            estimated_exit_count=164,
            density_level="high",
            context_tags=["Peak office rush", "Heavy coach load", "Baner corridor"],
            weather_or_condition="Light drizzle · Evening peak",
            confidence=0.94,
            visual_summary="Dense standing crowd near doors A2–B4 preparing to disembark at Balewadi exit gate.",
        )
        forecast = ForecastWindow(
            window_minutes=15,
            next_train_eta_min=5,
            predicted_exiting_passengers=172,
            feeder_capacity_gap=48,
            surge_level="high",
            top_corridors=["Baner", "Balewadi", "Wakad"],
        )
        rec = DispatchRecommendation(
            id=f"rec-{sid}-hold-214",
            station_id=sid,
            station_name=station["name"],
            line_id=line_id,
            severity="high",
            title=f"Hold {bus_route} at {name} for 3 min",
            rationale="172 riders projected off incoming Pink Line train; holding departure prevents a 14-min wait gap.",
            action_type="hold_bus",
            bus_route=bus_route,
            hold_minutes=3,
            extra_autos=2,
            synced_badge_text=f"Synced · {bus_route.replace('PMPML ', 'Bus ')} Held",
            estimated_exits=172,
            next_train_eta_min=5,
            context_tags=perception.context_tags,
            status="pending",
            source="simulated",
            driver_alerts=MultilingualAlert(
                en="Balewadi Exit · High demand in 5 min · Shared rides to Baner",
                hi="बालेवाड़ी एग्ज़िट · 5 मिनट में ज़्यादा भीड़ · बानेर के लिए शेयर ऑटो",
                mr="बालेवाडी बाहेर पडण्याचे गेट · ५ मिनिटांत जास्त गर्दी · बाणेरकडे शेअर रिक्षा",
            ),
            created_at=_now_iso(),
        )
        return AnalyzeFrameResponse(
            station_id=sid,
            perception=perception,
            forecast=forecast,
            recommendation=rec,
            is_fallback=True,
            used_fallback=True,
            model_used="cached-fallback",
        )

    if sid == "swargate":
        perception = PerceptionResult(
            estimated_exit_count=185,
            density_level="high",
            context_tags=["South Pune interchange", "Evening peak rush", "Katraj · Bibwewadi"],
            weather_or_condition="Evening rush · Swargate terminal concourse",
            confidence=0.95,
            visual_summary="Dense exiting passenger stream heading toward Katraj and Bibwewadi feeder bays.",
        )
        forecast = ForecastWindow(
            window_minutes=15,
            next_train_eta_min=4,
            predicted_exiting_passengers=185,
            feeder_capacity_gap=58,
            surge_level="high",
            top_corridors=["Katraj", "Bibwewadi", "Market Yard"],
        )
        rec = DispatchRecommendation(
            id=f"rec-{sid}-hold-2b",
            station_id=sid,
            station_name=station["name"],
            line_id=line_id,
            severity="high",
            title="Hold Metro Shuttle 2B for 3 min",
            rationale="185 riders exiting in 4 min; holding Shuttle 2B covers Katraj & Bibwewadi transfers.",
            action_type="hold_bus",
            bus_route=bus_route,
            hold_minutes=3,
            extra_autos=3,
            synced_badge_text="Synced · Metro Shuttle 2B active",
            estimated_exits=185,
            next_train_eta_min=4,
            context_tags=perception.context_tags,
            status="pending",
            source="simulated",
            driver_alerts=MultilingualAlert(
                en="Swargate Exit · High demand in 4 min · Shared rides to Katraj & Bibwewadi",
                hi="स्वारगेट एग्ज़िट · 4 मिनट में ज़्यादा भीड़ · कात्रज और बिबवेवाड़ी के लिए शेयर ऑटो",
                mr="स्वारगेट गेट · ४ मिनिटांत जास्त गर्दी · कात्रज आणि बिबवेवाडीकडे शेअर रिक्षा",
            ),
            created_at=_now_iso(),
        )
        return AnalyzeFrameResponse(
            station_id=sid,
            perception=perception,
            forecast=forecast,
            recommendation=rec,
            is_fallback=True,
            used_fallback=True,
            model_used="cached-fallback",
        )

    if sid == "ramwadi":
        perception = PerceptionResult(
            estimated_exit_count=160,
            density_level="high",
            context_tags=["East IT corridor surge", "Viman Nagar · Kharadi", "Evening peak"],
            weather_or_condition="Evening IT peak · Ramwadi exit gate",
            confidence=0.94,
            visual_summary="Heavy commuter outflow queued along Ramwadi east escalator for Kharadi shuttles.",
        )
        forecast = ForecastWindow(
            window_minutes=15,
            next_train_eta_min=5,
            predicted_exiting_passengers=160,
            feeder_capacity_gap=44,
            surge_level="high",
            top_corridors=["Kharadi IT Park", "Viman Nagar", "Kalyani Nagar"],
        )
        rec = DispatchRecommendation(
            id=f"rec-{sid}-kharadi",
            station_id=sid,
            station_name=station["name"],
            line_id=line_id,
            severity="high",
            title="Dispatch 1 extra feeder (Kharadi IT Park Shuttle)",
            rationale="160 riders exiting in 5 min toward Kharadi IT Park & Viman Nagar.",
            action_type="dispatch_extra_feeder",
            bus_route=bus_route,
            hold_minutes=3,
            extra_autos=3,
            synced_badge_text="Synced · Kharadi IT Park Shuttle active",
            estimated_exits=160,
            next_train_eta_min=5,
            context_tags=perception.context_tags,
            status="pending",
            source="simulated",
            driver_alerts=MultilingualAlert(
                en="Ramwadi Exit · High demand in 5 min · Shared rides to Kharadi IT Park",
                hi="रामवाड़ी एग्ज़िट · 5 मिनट में ज़्यादा भीड़ · खराडी आईटी पार्क के लिए शेयर ऑटो",
                mr="रामवाडी गेट · ५ मिनिटांत जास्त गर्दी · खराडी आयटी पार्ककडे शेअर रिक्षा",
            ),
            created_at=_now_iso(),
        )
        return AnalyzeFrameResponse(
            station_id=sid,
            perception=perception,
            forecast=forecast,
            recommendation=rec,
            is_fallback=True,
            used_fallback=True,
            model_used="cached-fallback",
        )

    if sid == "hinjawadi-phase-2" or scenario == "hinjawadi_surge":
        perception = PerceptionResult(
            estimated_exit_count=218,
            density_level="high",
            context_tags=["IT Park shift change", "Coach 3–4 full", "Light rain"],
            weather_or_condition="Monsoon drizzle · 18:05 IT shift exit",
            confidence=0.96,
            visual_summary="High-density commuter wave queued at Hinjawadi Phase 2 concourse and north escalator.",
        )
        forecast = ForecastWindow(
            window_minutes=15,
            next_train_eta_min=4,
            predicted_exiting_passengers=225,
            feeder_capacity_gap=74,
            surge_level="high",
            top_corridors=["Hinjawadi Ph 3", "Wakad", "Baner"],
        )
        rec = DispatchRecommendation(
            id=f"rec-{sid}-surge-e12",
            station_id=sid,
            station_name=station["name"],
            line_id=line_id,
            severity="high",
            title="Dispatch 1 extra feeder to Hinjawadi Phase 2",
            rationale="225 riders arriving in 4 min; PMPML E-12 capacity exceeded by 74 riders under light rain.",
            action_type="dispatch_extra_feeder",
            bus_route=bus_route,
            hold_minutes=3,
            extra_autos=4,
            synced_badge_text="Synced · Extra Feeder + E-12 Held",
            estimated_exits=225,
            next_train_eta_min=4,
            context_tags=perception.context_tags,
            status="pending",
            source="simulated",
            driver_alerts=MultilingualAlert(
                en="Hinjawadi Ph 2 Exit · High demand in 4 min · Shared rides to Hinjawadi Ph 3 & Wakad",
                hi="हिंजवडी फेज़ 2 एग्ज़िट · 4 मिनट में तेज़ भीड़ · फेज़ 3 और वाकड के लिए शेयर ऑटो",
                mr="हिंजवडी फेज २ गेट · ४ मिनिटांत जास्त गर्दी · फेज ३ आणि वाकडकडे शेअर रिक्षा",
            ),
            created_at=_now_iso(),
        )
        return AnalyzeFrameResponse(
            station_id=sid,
            perception=perception,
            forecast=forecast,
            recommendation=rec,
            is_fallback=True,
            used_fallback=True,
            model_used="cached-fallback",
        )

    # Generic fallback for any other station
    top_corridor = station["auto_pool"]["corridor"]
    est = station["baseline_exits"] + 42
    eta = station["next_train_eta_min"]
    perception = PerceptionResult(
        estimated_exit_count=est,
        density_level="moderate",
        context_tags=["Evening peak", "Feeder sync window"],
        weather_or_condition="Clear evening peak",
        confidence=0.91,
        visual_summary=f"Steady commuter buildup observed near {name} exit concourse.",
    )
    forecast = ForecastWindow(
        window_minutes=15,
        next_train_eta_min=eta,
        predicted_exiting_passengers=est,
        feeder_capacity_gap=32,
        surge_level="moderate",
        top_corridors=list(station["destination_splits"].keys())[:3],
    )
    rec = DispatchRecommendation(
        id=f"rec-{sid}-hold",
        station_id=sid,
        station_name=station["name"],
        line_id=line_id,
        severity="moderate",
        title=f"Hold {bus_route} at {name} for 3 min",
        rationale=f"{est} exiting riders in {eta} min; syncing {bus_route} captures full transfer load.",
        action_type="hold_bus",
        bus_route=bus_route,
        hold_minutes=3,
        extra_autos=2,
        synced_badge_text=f"Synced · {bus_route.replace('PMPML ', 'Bus ')} Held",
        estimated_exits=est,
        next_train_eta_min=eta,
        context_tags=perception.context_tags,
        status="pending",
        source="simulated",
        driver_alerts=MultilingualAlert(
            en=f"{name} Exit · High demand in {eta} min · Shared rides to {top_corridor}",
            hi=f"{name} एग्ज़िट · {eta} मिनट में ज़्यादा भीड़ · {top_corridor} के लिए शेयर ऑटो",
            mr=f"{name} गेट · {eta} मिनिटांत जास्त गर्दी · {top_corridor} कडे शेअर रिक्षा",
        ),
        created_at=_now_iso(),
    )
    return AnalyzeFrameResponse(
        station_id=sid,
        perception=perception,
        forecast=forecast,
        recommendation=rec,
        is_fallback=True,
        used_fallback=True,
        model_used="cached-fallback",
    )


def get_initial_recommendations() -> Dict[str, DispatchRecommendation]:
    """Seed initial dispatcher queue across Pink, Purple, and Aqua lines."""
    balewadi = get_cached_analysis_fallback("balewadi", "balewadi_hold").recommendation
    balewadi.source = "live_schedule"
    balewadi.next_train_eta_min = 8
    balewadi.driver_alerts = MultilingualAlert(
        en="Balewadi Exit · High demand in 8 min · Shared rides to Baner",
        hi="बालेवाड़ी एग्ज़िट · 8 मिनट में ज़्यादा भीड़ · बानेर के लिए शेयर ऑटो",
        mr="बालेवाडी बाहेर पडण्याचे गेट · ८ मिनिटांत जास्त गर्दी · बाणेरकडे शेअर रिक्षा",
    )

    hinjawadi = get_cached_analysis_fallback("hinjawadi-phase-2", "hinjawadi_surge").recommendation
    hinjawadi.source = "live_schedule"
    hinjawadi.severity = "high"
    hinjawadi.status = "pending"

    wakad = get_cached_analysis_fallback("wakad-chowk").recommendation
    wakad.source = "live_schedule"

    swargate = DispatchRecommendation(
        id="rec-swargate-hold-2b",
        station_id="swargate",
        station_name="Swargate",
        line_id="purple",
        severity="high",
        title="Hold Metro Shuttle 2B for 3 min",
        rationale="185 riders exiting in 4 min; holding Shuttle 2B covers Katraj & Bibwewadi transfers.",
        action_type="hold_bus",
        bus_route="Metro Shuttle 2B",
        hold_minutes=3,
        extra_autos=3,
        synced_badge_text="Synced · Shuttle 2B Held",
        estimated_exits=185,
        next_train_eta_min=4,
        context_tags=["South Pune interchange", "Katraj · Bibwewadi rush"],
        status="pending",
        source="live_schedule",
        driver_alerts=MultilingualAlert(
            en="Swargate Exit · High demand in 4 min · Shared rides to Katraj & Bibwewadi",
            hi="स्वारगेट एग्ज़िट · 4 मिनट में ज़्यादा भीड़ · कात्रज और बिबवेवाड़ी के लिए शेयर ऑटो",
            mr="स्वारगेट गेट · ४ मिनिटांत जास्त गर्दी · कात्रज आणि बिबवेवाडीकडे शेअर रिक्षा",
        ),
        created_at="2026-12-03T12:22:00Z",
    )

    civil_court = get_cached_analysis_fallback("civil-court").recommendation
    civil_court.source = "live_schedule"

    pcmc = get_cached_analysis_fallback("pcmc").recommendation
    pcmc.source = "live_schedule"

    ramwadi = DispatchRecommendation(
        id="rec-ramwadi-kharadi",
        station_id="ramwadi",
        station_name="Ramwadi",
        line_id="aqua",
        severity="high",
        title="Dispatch 1 extra feeder (Kharadi IT Park Shuttle)",
        rationale="160 riders exiting in 5 min toward Kharadi IT Park & Viman Nagar.",
        action_type="dispatch_extra_feeder",
        bus_route="Kharadi IT Park Shuttle",
        hold_minutes=3,
        extra_autos=3,
        synced_badge_text="Synced · Kharadi Shuttle Dispatched",
        estimated_exits=160,
        next_train_eta_min=5,
        context_tags=["East IT corridor surge", "Kharadi · Viman Nagar"],
        status="pending",
        source="live_schedule",
        driver_alerts=MultilingualAlert(
            en="Ramwadi Exit · High demand in 5 min · Shared rides to Kharadi",
            hi="रामवाड़ी एग्ज़िट · 5 मिनट में ज़्यादा भीड़ · खराडी के लिए शेयर ऑटो",
            mr="रामवाडी गेट · ५ मिनिटांत जास्त गर्दी · खराडीकडे शेअर रिक्षा",
        ),
        created_at="2026-12-03T12:18:00Z",
    )

    pune_station = get_cached_analysis_fallback("pune-railway-station").recommendation
    pune_station.source = "live_schedule"

    nal_stop = get_cached_analysis_fallback("nal-stop").recommendation
    nal_stop.source = "live_schedule"

    return {
        balewadi.id: balewadi,
        hinjawadi.id: hinjawadi,
        wakad.id: wakad,
        swargate.id: swargate,
        civil_court.id: civil_court,
        pcmc.id: pcmc,
        ramwadi.id: ramwadi,
        pune_station.id: pune_station,
        nal_stop.id: nal_stop,
    }
