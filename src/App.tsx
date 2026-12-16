import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';

const SUPABASE_URL = 'https://pjbtlbdiuitolzmghqdv.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_vaCE7GGmMZUJgH63qdoXeA_q8ykJpFf';

interface Spot {
  id: string;
  category: string;
  name: string;
  address: string;
  note: string;
  region: string;
  lat: number | null;
  lng: number | null;
  visited: boolean;
  created_at: string;
}

type DbStatus = 'loading' | 'connected' | 'error';
type RealtimeStatus = 'connecting' | 'live' | 'disconnected';

const CATEGORIES = [
  '전체',
  '관광지',
  '시장',
  '소품샵',
  '카페',
  '횟집',
  '한식',
  '양식/펍',
];
const REGIONS = ['전체', '영일대/죽도', '구룡포/호미곶', '청하/오도리', '기타'];

// 권역별 기본 좌표 (DB에 lat/lng가 비어 있는 장소 보완용)
const REGION_CENTER: Record<string, [number, number]> = {
  '영일대/죽도': [36.0561, 129.3782],
  '구룡포/호미곶': [35.9912, 129.5606],
  '청하/오도리': [36.1539, 129.3982],
  기타: [36.0365, 129.3694],
};

// Leaflet 기본 마커 아이콘 설정
const defaultIcon = L.icon({
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl:
    'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

function FlyToSpot({ center }: { center: [number, number] | null }) {
  const map = useMap();
  useEffect(() => {
    if (center) {
      map.flyTo(center, 14, { duration: 0.7 });
    }
  }, [center, map]);
  return null;
}

export default function App() {
  const [pin, setPin] = useState<string>(
    () => localStorage.getItem('trip_pin') || 'pohang2026'
  );
  const [spots, setSpots] = useState<Spot[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('전체');
  const [selectedRegion, setSelectedRegion] = useState<string>('전체');
  const [focusCenter, setFocusCenter] = useState<[number, number] | null>(null);
  const [dbStatus, setDbStatus] = useState<DbStatus>('loading');
  const [realtimeStatus, setRealtimeStatus] =
    useState<RealtimeStatus>('connecting');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [form, setForm] = useState({
    category: '카페',
    name: '',
    address: '',
    note: '',
    region: '영일대/죽도',
  });

  const supabase = useMemo(() => {
    return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { 'x-trip-pin': pin } },
    });
  }, [pin]);

  const fetchSpots = useCallback(async () => {
    setDbStatus('loading');
    setErrorMsg('');

    const { data, error } = await supabase
      .from('pohang_spots')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      setDbStatus('error');
      setErrorMsg(`${error.message} (코드: ${error.code || '없음'})`);
      return;
    }

    setSpots((data as Spot[]) || []);
    setDbStatus('connected');
    setLastSyncedAt(new Date().toLocaleTimeString('ko-KR'));
  }, [supabase]);

  useEffect(() => {
    fetchSpots();

    setRealtimeStatus('connecting');
    const channel = supabase
      .channel('pohang-spots-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pohang_spots' },
        (payload) => {
          setLastSyncedAt(new Date().toLocaleTimeString('ko-KR'));
          if (payload.eventType === 'INSERT') {
            setSpots((prev) => [payload.new as Spot, ...prev]);
          } else if (payload.eventType === 'UPDATE') {
            setSpots((prev) =>
              prev.map((item) =>
                item.id === (payload.new as Spot).id
                  ? (payload.new as Spot)
                  : item
              )
            );
          } else if (payload.eventType === 'DELETE') {
            setSpots((prev) =>
              prev.filter(
                (item) => item.id !== (payload.old as { id: string }).id
              )
            );
          }
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('live');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRealtimeStatus('disconnected');
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, fetchSpots]);

  const getSpotCoords = (spot: Spot, index: number): [number, number] => {
    if (typeof spot.lat === 'number' && typeof spot.lng === 'number') {
      return [spot.lat, spot.lng];
    }
    const base = REGION_CENTER[spot.region] || REGION_CENTER['기타'];
    // 같은 권역 핀이 겹치지 않도록 미세 오프셋 적용
    const angle = index * 0.8;
    const offset = 0.003 + (index % 5) * 0.0012;
    return [
      base[0] + Math.cos(angle) * offset,
      base[1] + Math.sin(angle) * offset,
    ];
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.address.trim()) return;

    const base = REGION_CENTER[form.region] || REGION_CENTER['기타'];
    const { error } = await supabase.from('pohang_spots').insert([
      {
        category: form.category,
        name: form.name.trim(),
        address: form.address.trim(),
        note: form.note.trim(),
        region: form.region,
        lat: base[0],
        lng: base[1],
      },
    ]);

    if (!error) {
      setForm({ ...form, name: '', address: '', note: '' });
      setErrorMsg('');
    } else {
      setErrorMsg(`추가 실패: ${error.message}`);
      alert('추가 실패: Supabase 키 또는 PIN 코드를 확인해주세요.');
    }
  };

  const toggleVisited = async (spot: Spot) => {
    const { error } = await supabase
      .from('pohang_spots')
      .update({ visited: !spot.visited })
      .eq('id', spot.id);

    if (error) {
      setErrorMsg(`상태 변경 실패: ${error.message}`);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('이 장소를 목록에서 삭제할까요?')) return;
    const { error } = await supabase.from('pohang_spots').delete().eq('id', id);
    if (error) {
      setErrorMsg(`삭제 실패: ${error.message}`);
    }
  };

  const getNaverMapUrl = (spot: Spot) =>
    `https://map.naver.com/p/search/${encodeURIComponent(`포항 ${spot.name}`)}`;

  const getGoogleMapUrl = (spot: Spot) =>
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${spot.name} ${spot.address}`
    )}`;

  const filteredSpots = spots.filter((s) => {
    const matchCat =
      selectedCategory === '전체' || s.category === selectedCategory;
    const matchReg = selectedRegion === '전체' || s.region === selectedRegion;
    return matchCat && matchReg;
  });

  const statusBadgeStyle = {
    loading: {
      bg: '#fff8e1',
      color: '#8a6100',
      border: '#ffe082',
      text: 'DB 불러오는 중...',
    },
    connected: {
      bg: '#e8f5e9',
      color: '#1b5e20',
      border: '#a5d6a7',
      text: `DB 연결됨 (${spots.length}건)`,
    },
    error: {
      bg: '#ffebee',
      color: '#b71c1c',
      border: '#ef9a9a',
      text: 'DB 불러오기 실패',
    },
  }[dbStatus];

  const defaultMapCenter: [number, number] =
    selectedRegion !== '전체' && REGION_CENTER[selectedRegion]
      ? REGION_CENTER[selectedRegion]
      : [36.0561, 129.3782];

  return (
    <div
      style={{
        maxWidth: 780,
        margin: '0 auto',
        padding: 16,
        fontFamily: 'sans-serif',
        color: '#222',
        background: '#fff',
        minHeight: '100vh',
      }}
    >
      <h2>포항 여행 실시간 공유 리스트 ({filteredSpots.length}곳)</h2>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
          padding: 10,
          borderRadius: 8,
          marginBottom: 12,
          background: statusBadgeStyle.bg,
          color: statusBadgeStyle.color,
          border: `1px solid ${statusBadgeStyle.border}`,
          fontSize: 13,
          fontWeight: 'bold',
        }}
      >
        <span>● {statusBadgeStyle.text}</span>
        <span style={{ fontWeight: 'normal' }}>
          | 실시간:{' '}
          {realtimeStatus === 'live'
            ? '연결됨'
            : realtimeStatus === 'connecting'
            ? '연결 중'
            : '끊김'}
        </span>
        {lastSyncedAt && (
          <span style={{ fontWeight: 'normal' }}>
            | 최근 동기화: {lastSyncedAt}
          </span>
        )}
        <button
          type="button"
          onClick={fetchSpots}
          style={{
            marginLeft: 'auto',
            padding: '4px 10px',
            fontSize: 12,
            cursor: 'pointer',
            borderRadius: 6,
            border: '1px solid rgba(0,0,0,0.15)',
            background: '#fff',
            color: '#222',
          }}
        >
          새로고침
        </button>
      </div>

      {errorMsg && (
        <div
          style={{
            padding: 10,
            borderRadius: 8,
            marginBottom: 12,
            background: '#fff5f5',
            border: '1px solid #feb2b2',
            color: '#c53030',
            fontSize: 13,
          }}
        >
          오류 상세: {errorMsg}
        </div>
      )}

      <div
        style={{
          marginBottom: 12,
          display: 'flex',
          gap: 8,
          alignItems: 'center',
        }}
      >
        <label>공유 PIN:</label>
        <input
          type="password"
          value={pin}
          onChange={(e) => {
            setPin(e.target.value);
            localStorage.setItem('trip_pin', e.target.value);
          }}
          style={{ padding: 6, width: 140 }}
        />
      </div>

      <form
        onSubmit={handleAdd}
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 8,
          padding: 12,
          border: '1px solid #ddd',
          borderRadius: 8,
          marginBottom: 16,
        }}
      >
        <select
          value={form.category}
          onChange={(e) => setForm({ ...form, category: e.target.value })}
          style={{ padding: 6 }}
        >
          {CATEGORIES.filter((c) => c !== '전체').map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={form.region}
          onChange={(e) => setForm({ ...form, region: e.target.value })}
          style={{ padding: 6 }}
        >
          {REGIONS.filter((r) => r !== '전체').map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <input
          placeholder="상호명 (예: 환여횟집)"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          style={{ padding: 6 }}
        />
        <input
          placeholder="주소 (예: 경북 포항시 북구 해안로 189-1)"
          value={form.address}
          onChange={(e) => setForm({ ...form, address: e.target.value })}
          style={{ padding: 6 }}
        />
        <input
          placeholder="비고 (메모, 영업시간, 추천메뉴)"
          value={form.note}
          onChange={(e) => setForm({ ...form, note: e.target.value })}
          style={{ gridColumn: '1 / -1', padding: 6 }}
        />
        <button
          type="submit"
          style={{
            gridColumn: '1 / -1',
            padding: 8,
            cursor: 'pointer',
            background: '#0b57d0',
            color: '#fff',
            border: 'none',
            borderRadius: 6,
            fontWeight: 'bold',
          }}
        >
          + 장소 추가 (동행자 화면에 즉시 반영)
        </button>
      </form>

      <div
        style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}
      >
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            onClick={() => setSelectedCategory(cat)}
            style={{
              padding: '4px 10px',
              background: selectedCategory === cat ? '#222' : '#f1f1f1',
              color: selectedCategory === cat ? '#fff' : '#222',
              border: 'none',
              borderRadius: 16,
              cursor: 'pointer',
            }}
          >
            {cat}
          </button>
        ))}
      </div>

      <div
        style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 16 }}
      >
        {REGIONS.map((reg) => (
          <button
            key={reg}
            onClick={() => {
              setSelectedRegion(reg);
              setFocusCenter(
                reg !== '전체' && REGION_CENTER[reg]
                  ? REGION_CENTER[reg]
                  : [36.0561, 129.3782]
              );
            }}
            style={{
              padding: '4px 10px',
              background: selectedRegion === reg ? '#0b57d0' : '#eef3fc',
              color: selectedRegion === reg ? '#fff' : '#0b57d0',
              border: 'none',
              borderRadius: 16,
              cursor: 'pointer',
            }}
          >
            {reg}
          </button>
        ))}
      </div>

      {/* 포항 지도 핀 표시 영역 */}
      <div
        style={{
          height: 360,
          width: '100%',
          borderRadius: 10,
          overflow: 'hidden',
          border: '1px solid #d0d7de',
          marginBottom: 16,
        }}
      >
        <MapContainer
          center={defaultMapCenter}
          zoom={11}
          style={{ height: '100%', width: '100%' }}
        >
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <FlyToSpot center={focusCenter} />
          {filteredSpots.map((spot, idx) => {
            const coords = getSpotCoords(spot, idx);
            return (
              <Marker key={spot.id} position={coords} icon={defaultIcon}>
                <Popup>
                  <div style={{ minWidth: 160 }}>
                    <div
                      style={{
                        fontSize: 11,
                        color: '#0b57d0',
                        fontWeight: 'bold',
                      }}
                    >
                      [{spot.category} · {spot.region}]{' '}
                      {spot.visited ? '· 방문완료' : ''}
                    </div>
                    <div
                      style={{
                        fontWeight: 'bold',
                        fontSize: 14,
                        margin: '2px 0',
                      }}
                    >
                      {spot.name}
                    </div>
                    <div style={{ fontSize: 12, color: '#555' }}>
                      {spot.address}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        gap: 8,
                        marginTop: 6,
                        fontSize: 12,
                      }}
                    >
                      <a
                        href={getNaverMapUrl(spot)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        네이버지도
                      </a>
                      <a
                        href={getGoogleMapUrl(spot)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        구글맵
                      </a>
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}
        </MapContainer>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {filteredSpots.map((spot, idx) => {
          const coords = getSpotCoords(spot, idx);
          return (
            <div
              key={spot.id}
              style={{
                padding: 12,
                border: '1px solid #e0e0e0',
                borderRadius: 8,
                opacity: spot.visited ? 0.6 : 1,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <div>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 'bold',
                      color: '#0b57d0',
                      marginRight: 6,
                    }}
                  >
                    [{spot.category} · {spot.region}]
                  </span>
                  <strong
                    style={{
                      textDecoration: spot.visited ? 'line-through' : 'none',
                    }}
                  >
                    {spot.name}
                  </strong>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => setFocusCenter(coords)}
                    style={{ padding: '4px 8px', cursor: 'pointer' }}
                  >
                    지도에서 보기
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleVisited(spot)}
                    style={{ padding: '4px 8px', cursor: 'pointer' }}
                  >
                    {spot.visited ? '방문취소' : '방문완료'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(spot.id)}
                    style={{
                      padding: '4px 8px',
                      color: 'crimson',
                      cursor: 'pointer',
                    }}
                  >
                    삭제
                  </button>
                </div>
              </div>

              <div style={{ fontSize: 13, color: '#555', marginTop: 4 }}>
                {spot.address}
              </div>
              {spot.note && (
                <div style={{ fontSize: 12, color: '#777', marginTop: 2 }}>
                  메모: {spot.note}
                </div>
              )}

              <div
                style={{ display: 'flex', gap: 8, marginTop: 8, fontSize: 13 }}
              >
                <a
                  href={getNaverMapUrl(spot)}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#03c75a', fontWeight: 'bold' }}
                >
                  네이버지도 열기
                </a>
                <span>|</span>
                <a
                  href={getGoogleMapUrl(spot)}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#4285f4', fontWeight: 'bold' }}
                >
                  구글맵 열기
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
